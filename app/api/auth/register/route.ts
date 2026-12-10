import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { isSuperadminEmail } from "@/lib/auth-tokens"
import { APP_VERSION } from "@/lib/changelog"
import bcrypt from "bcryptjs"
import crypto from "crypto"
import { z } from "zod"
import { isValidSlug, RESERVED_SUBDOMAINS } from "@/lib/tenant"
import { sendVerificationEmail } from "@/lib/email"
import { verifyGoogleIdToken } from "@/lib/google"
import { isRubroId, DEFAULT_RUBRO_ID } from "@/lib/rubros"
import { seedOrganizationFromRubro } from "@/lib/rubros/seed"

// Schema de validación (password opcional para Google)
const registerSchema = z.object({
  // Datos de la organización
  organizacion: z.object({
    nombre: z.string().min(2, "El nombre debe tener al menos 2 caracteres").max(120, "El nombre no puede exceder 120 caracteres"),
    slug: z.string().min(3, "El subdominio debe tener al menos 3 caracteres").max(50),
    telefono: z.string().optional(),
    email: z.string().email("Email inválido").optional().or(z.literal("")),
    direccion: z.string().optional(),
    // Pack de rubro elegido en el registro. Define los tipos de equipo, el
    // vocabulario y los checklists con los que nace la organizacion.
    rubro: z
      .string()
      .optional()
      .refine((v) => v === undefined || v === "" || isRubroId(v), {
        message: "Rubro invalido",
      }),
    // Texto libre para el rubro generico ("maquinas de cafe"). De aca sale el
    // nombre del tipo de equipo y el vocabulario, que es lo que cubre el long
    // tail de oficios sin escribir un pack por cada uno.
    rubroDetalle: z.string().max(120).optional(),
  }),
  // Datos del usuario admin (nombre y email pueden estar vacíos si hay googleIdToken)
  usuario: z.object({
    nombre: z.string().max(100, "El nombre no puede exceder 100 caracteres").default(""),
    email: z.string().default(""),
    password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").optional(),
  }),
  // Google ID Token (opcional, para registro con Google)
  googleIdToken: z.string().optional(),
  // UTM params (capturados de la landing)
  utm: z
    .object({
      utm_source: z.string().optional(),
      utm_medium: z.string().optional(),
      utm_campaign: z.string().optional(),
      utm_content: z.string().optional(),
      utm_term: z.string().optional(),
    })
    .nullable()
    .optional(),
})

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()

    // Validar datos
    const validationResult = registerSchema.safeParse(body)
    if (!validationResult.success) {
      const errors = validationResult.error.issues.map((e) => e.message)
      return NextResponse.json(
        { error: errors.join(", ") },
        { status: 400 }
      )
    }

    const { organizacion, usuario, googleIdToken, utm } = validationResult.data

    // Un rubro vacio o ausente cae al pack generico: preferimos una base neutral
    // antes que sembrar el rubro de otro oficio.
    const rubro = organizacion.rubro && organizacion.rubro !== ""
      ? organizacion.rubro
      : DEFAULT_RUBRO_ID

    // Solo tiene sentido junto al pack generico; los curados lo ignoran.
    const rubroDetalle = organizacion.rubroDetalle?.trim() || null

    // Determinar si es registro con Google
    const isGoogleRegister = !!googleIdToken
    let googleEmail: string | null = null
    let googleName: string | null = null

    if (isGoogleRegister) {
      // Verificar el token de Google
      try {
        const googleUser = await verifyGoogleIdToken(googleIdToken)
        googleEmail = googleUser.email
        googleName = googleUser.name
      } catch {
        return NextResponse.json(
          { error: "Token de Google inválido. Intentá de nuevo." },
          { status: 400 }
        )
      }
    } else {
      // Registro tradicional: validar campos obligatorios
      if (!usuario.nombre || usuario.nombre.length < 2) {
        return NextResponse.json(
          { error: "El nombre debe tener al menos 2 caracteres" },
          { status: 400 }
        )
      }
      if (!usuario.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(usuario.email)) {
        return NextResponse.json(
          { error: "Email inválido" },
          { status: 400 }
        )
      }
      if (!usuario.password) {
        return NextResponse.json(
          { error: "La contraseña es requerida" },
          { status: 400 }
        )
      }
    }

    // Para Google, usar el email verificado por Google.
    // Normalizamos a lowercase+trim porque `.eq("email", ...)` de PostgREST es
    // case-sensitive: si guardamos "Kompucel@gmail.com" y el usuario intenta
    // loguearse con "kompucel@gmail.com", el lookup falla y ve "Credenciales
    // incorrectas" aunque la password sea correcta.
    const userEmail = (isGoogleRegister ? googleEmail! : usuario.email).trim().toLowerCase()
    const userName = isGoogleRegister ? (usuario.nombre || googleName!) : usuario.nombre

    // Validar formato del slug
    const slugValidation = isValidSlug(organizacion.slug)
    if (!slugValidation.valid) {
      return NextResponse.json(
        { error: slugValidation.error || "Subdominio inválido" },
        { status: 400 }
      )
    }

    // Verificar que el slug no sea reservado
    if (RESERVED_SUBDOMAINS.has(organizacion.slug.toLowerCase())) {
      return NextResponse.json(
        { error: "Este subdominio está reservado" },
        { status: 400 }
      )
    }

    // Los emails de SUPERADMIN_EMAILS quedan reservados: el acceso al panel se
    // decide por email, así que un usuario de tenant con uno de ellos (y su
    // propia contraseña + 2FA) entraría a admin.*. Misma respuesta que un
    // duplicado, para no revelar cuáles son.
    if (isSuperadminEmail(userEmail)) {
      return NextResponse.json(
        { error: "Ya existe una cuenta con este email" },
        { status: 400 }
      )
    }

    // Verificar que el email del usuario no exista. Corre antes de cualquier
    // insert y es común a credentials y Google (ambos usan `userEmail`).
    const { data: existingUser, error: existingUserError } = await supabaseAdmin
      .from("users")
      .select("id, deleted_at, organizations(deletion_requested_at)")
      .eq("email", userEmail)
      .single()

    // PGRST116 = "no rows" con .single(): el email está libre. Cualquier otro
    // error es una falla real: abortar antes de crear nada (falla cerrado).
    if (existingUserError && existingUserError.code !== "PGRST116") {
      console.error("Error checking existing user:", existingUserError)
      return NextResponse.json(
        { error: "Error interno del servidor" },
        { status: 500 }
      )
    }

    if (existingUser) {
      // Dos formas de estar "en gracia": el usuario se dio de baja (users.deleted_at)
      // o su taller pidió eliminarse (organizations.deletion_requested_at; en ese
      // caso los usuarios NO llevan deleted_at).
      const rel = existingUser.organizations as
        | { deletion_requested_at?: string | null }
        | Array<{ deletion_requested_at?: string | null }>
        | null
      const org = Array.isArray(rel) ? rel[0] : rel
      if (existingUser.deleted_at || org?.deletion_requested_at) {
        return NextResponse.json(
          {
            error: "Esta cuenta está en proceso de eliminación, escribí a soporte",
            code: "ACCOUNT_PENDING_DELETION",
          },
          { status: 400 }
        )
      }
      return NextResponse.json(
        { error: "Ya existe una cuenta con este email" },
        { status: 400 }
      )
    }

    // Verificar que el slug no exista
    const { data: existingOrg } = await supabaseAdmin
      .from("organizations")
      .select("id")
      .eq("slug", organizacion.slug)
      .single()

    if (existingOrg) {
      return NextResponse.json(
        { error: "Este subdominio ya está en uso" },
        { status: 400 }
      )
    }

    const slug = organizacion.slug

    // Crear la organización
    const { data: newOrg, error: orgError } = await supabaseAdmin
      .from("organizations")
      .insert({
        nombre: organizacion.nombre,
        slug: slug,
        email: organizacion.email || null,
        telefono: organizacion.telefono || null,
        direccion: organizacion.direccion || null,
        activo: true,
        nombre_mostrar: organizacion.nombre,
        rubro,
        rubro_detalle: rubroDetalle,
        notificaciones_email: true,
        notificaciones_whatsapp: false,
        dias_recordatorio: 3,
        // UTM tracking
        ...(utm?.utm_source && { utm_source: utm.utm_source }),
        ...(utm?.utm_medium && { utm_medium: utm.utm_medium }),
        ...(utm?.utm_campaign && { utm_campaign: utm.utm_campaign }),
        ...(utm?.utm_content && { utm_content: utm.utm_content }),
        ...(utm?.utm_term && { utm_term: utm.utm_term }),
      })
      .select()
      .single()

    if (orgError || !newOrg) {
      console.error("Error creating organization:", orgError)
      return NextResponse.json(
        { error: "Error al crear la organización" },
        { status: 500 }
      )
    }

    // Hash de la contraseña (null para Google)
    const hashedPassword = usuario.password
      ? await bcrypt.hash(usuario.password, 10)
      : null

    // Para Google, email ya está verificado. Para credentials, generar token de verificación
    const verificationToken = isGoogleRegister ? null : crypto.randomBytes(32).toString("hex")
    const verificationExpires = isGoogleRegister ? null : new Date(Date.now() + 24 * 60 * 60 * 1000) // 24 horas

    // Crear el usuario admin
    const { data: newUser, error: userError } = await supabaseAdmin
      .from("users")
      .insert({
        email: userEmail,
        password: hashedPassword,
        nombre: userName,
        rol: "ADMIN",
        organization_id: newOrg.id,
        email_verified: isGoogleRegister, // Google = ya verificado
        email_verification_token: verificationToken,
        email_verification_expires: verificationExpires?.toISOString() || null,
        provider: isGoogleRegister ? "google" : "credentials",
        // Cuenta nueva: el changelog anterior no le aplica (auditoría UX §5.1).
        last_seen_version: APP_VERSION,
      })
      .select("id, email, nombre, rol")
      .single()

    if (userError || !newUser) {
      console.error("Error creating user:", userError)
      // Rollback: eliminar la organización creada
      await supabaseAdmin.from("organizations").delete().eq("id", newOrg.id)
      return NextResponse.json(
        { error: "Error al crear el usuario" },
        { status: 500 }
      )
    }

    // Crear los contadores de la organización
    const { error: countersError } = await supabaseAdmin
      .from("organization_counters")
      .insert({
        organization_id: newOrg.id,
        next_order_number: 1,
        next_quote_number: 1,
        next_invoice_number: 1,
      })

    if (countersError) {
      console.error("Error creating counters:", countersError)
    }

    // Crear progreso de onboarding
    const { error: onboardingError } = await supabaseAdmin
      .from("onboarding_progress")
      .insert({ organization_id: newOrg.id })
    if (onboardingError) {
      console.error("Error creating onboarding progress:", onboardingError)
    }

    // Sembrar la organizacion con el pack de su rubro: tipos de equipo con su
    // config, vocabulario y checklists de recepcion.
    //
    // Antes esto estaba partido en dos lugares y ninguno sabia a que se dedicaba
    // el negocio: un trigger de base sembraba ocho tipos de electronica (migs
    // 014/021/092, dado de baja en la 307) y aca se insertaba a mano un checklist
    // de celular ("Pantalla en buen estado", "Cargador incluido") para cualquier
    // rubro.
    //
    // No hacemos rollback si falla: la org es usable igual y `ensureTiposExist`
    // la recupera en el primer GET de tipos. Abortar el registro por esto seria
    // mucho peor que arrancar sin checklist.
    try {
      const seedResult = await seedOrganizationFromRubro(
        newOrg.id,
        rubro,
        supabaseAdmin,
        rubroDetalle
      )
      if (seedResult.errors.length > 0) {
        console.error("Rubro seed completed with errors:", seedResult.errors)
      }
    } catch (seedError) {
      console.error("Error seeding organization from rubro:", seedError)
    }

    // Enviar email de verificación (solo para registro con credentials).
    // Rastreamos si el envío efectivamente salió: NO hacemos rollback si falla
    // (el usuario puede reenviar), pero se lo informamos al cliente para no
    // mostrarle un "revisá tu email" cuando el mail nunca se envió.
    let verificationEmailSent = false
    if (!isGoogleRegister && verificationToken) {
      try {
        await sendVerificationEmail({
          email: userEmail,
          token: verificationToken,
          nombre: userName,
          slug: newOrg.slug,
        })
        verificationEmailSent = true
      } catch (emailError) {
        console.error("Error sending verification email:", emailError)
        // No hacemos rollback, el usuario puede solicitar reenvío
      }
    }

    return NextResponse.json({
      success: true,
      message: isGoogleRegister
        ? "Cuenta creada exitosamente."
        : "Cuenta creada. Revisá tu email para verificar tu cuenta.",
      requiresVerification: !isGoogleRegister,
      // Para Google el email ya está verificado (no aplica envío).
      emailSent: isGoogleRegister ? true : verificationEmailSent,
      provider: isGoogleRegister ? "google" : "credentials",
      organization: {
        id: newOrg.id,
        nombre: newOrg.nombre,
        slug: newOrg.slug,
        rubro,
      },
      user: {
        id: newUser.id,
        email: newUser.email,
        nombre: newUser.nombre,
      },
    })
  } catch (error) {
    console.error("Register error:", error)
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    )
  }
}
