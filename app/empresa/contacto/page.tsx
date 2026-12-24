"use client"

import Link from "next/link"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import {
  ArrowLeft,
  Mail,
  Phone,
  MapPin,
  Clock,
  Send,
  CheckCircle,
} from "lucide-react"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { WhatsAppFloat } from "@/components/marketing/whatsapp-float"
import {
  CONTACT_EMAIL,
  CONTACT_PHONE_DISPLAY,
  CONTACT_PHONE_E164,
  whatsAppUrl,
} from "@/lib/contact"
import { AroCarga } from "@/components/ui/spinner"

const FORM_VACIO = {
  nombre: "",
  email: "",
  telefono: "",
  asunto: "",
  mensaje: "",
  // Campo trampa contra bots: oculto, una persona nunca lo completa.
  sitio: "",
}

export default function ContactoPage() {
  const [formData, setFormData] = useState(FORM_VACIO)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setSubmitted(false)
    setError(null)

    try {
      const res = await fetch("/api/public/contacto", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        setError(data?.error || "No pudimos enviar tu mensaje.")
        return
      }
      setSubmitted(true)
      setFormData(FORM_VACIO)
    } catch {
      setError("No pudimos enviar tu mensaje. Revisá tu conexión.")
    } finally {
      setLoading(false)
    }
  }

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    setSubmitted(false)
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    })
  }

  // Si el envío falla, lo escrito viaja en el enlace para no tener que repetirlo.
  const mailtoConTexto = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(formData.asunto)}&body=${encodeURIComponent(formData.mensaje)}`
  const whatsappConTexto = whatsAppUrl(`¡Hola! Soy ${formData.nombre}. ${formData.mensaje}`)

  const contactMethods = [
    {
      icon: Mail,
      title: "Email",
      description: "Nuestro equipo de soporte",
      value: CONTACT_EMAIL,
      href: `mailto:${CONTACT_EMAIL}`,
      color: "text-blue-600 dark:text-blue-400",
      bgColor: "bg-blue-50 dark:bg-blue-950/50",
    },
    {
      icon: Phone,
      title: "Teléfono",
      description: "Lun a Vie, 9am - 6pm",
      value: CONTACT_PHONE_DISPLAY,
      href: `tel:${CONTACT_PHONE_E164}`,
      color: "text-green-600 dark:text-green-400",
      bgColor: "bg-green-50 dark:bg-green-950/50",
    },
    {
      icon: WhatsAppIcon,
      title: "WhatsApp",
      description: "Respuesta rápida",
      value: CONTACT_PHONE_DISPLAY,
      href: whatsAppUrl("¡Hola! Necesito ayuda con STApp."),
      color: "text-emerald-600 dark:text-emerald-400",
      bgColor: "bg-emerald-50 dark:bg-emerald-950/50",
    },
  ]

  return (
    <div className="min-h-dvh bg-gradient-to-b from-muted/50 to-background">
      {/* Header */}
      <header className="border-b bg-card">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <Button asChild variant="ghost" className="gap-2">
            <Link href="/">
              <ArrowLeft className="h-4 w-4" />
              Volver al inicio
            </Link>
          </Button>
        </div>
      </header>

      {/* Hero Section */}
      <section className="py-16 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl mx-auto text-center">
            <h1 className="text-4xl sm:text-5xl font-bold text-foreground mb-6">
              Contactanos
            </h1>
            <p className="text-xl text-muted-foreground">
              ¿Tenés preguntas? Estamos acá para ayudarte. Envianos un mensaje y
              te responderemos lo antes posible.
            </p>
          </div>
        </div>
      </section>

      {/* Contact Methods */}
      <section className="pb-16">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-5xl mx-auto">
            <div className="grid md:grid-cols-3 gap-6">
              {contactMethods.map((method) => (
                <a
                  key={method.title}
                  href={method.href}
                  target={method.href.startsWith("http") ? "_blank" : undefined}
                  rel={method.href.startsWith("http") ? "noopener noreferrer" : undefined}
                  className="block"
                >
                  <Card className="h-full hover:shadow-lg transition-shadow cursor-pointer">
                    <CardContent className="pt-6 text-center">
                      <div
                        className={`w-14 h-14 ${method.bgColor} rounded-full flex items-center justify-center mx-auto mb-4`}
                      >
                        <method.icon className={`h-7 w-7 ${method.color}`} />
                      </div>
                      <h3 className="font-semibold text-foreground mb-1">
                        {method.title}
                      </h3>
                      <p className="text-sm text-muted-foreground mb-2">
                        {method.description}
                      </p>
                      <p className={`font-medium ${method.color}`}>
                        {method.value}
                      </p>
                    </CardContent>
                  </Card>
                </a>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Contact Form & Info */}
      <section className="pb-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-5xl mx-auto grid lg:grid-cols-3 gap-4 md:gap-8">
            {/* Form */}
            <div className="lg:col-span-2">
              <Card>
                <CardHeader>
                  <CardTitle>Envianos un mensaje</CardTitle>
                </CardHeader>
                <CardContent>
                  {submitted && (
                    <div role="status" className="mb-6 p-4 bg-success-50 border border-success-200 rounded-lg flex items-start gap-3">
                      <CheckCircle className="h-5 w-5 text-success-text mt-0.5 flex-shrink-0" />
                      <div>
                        <p className="text-success-text font-medium">
                          Recibimos tu mensaje
                        </p>
                        <p className="text-foreground text-sm mt-1">
                          Te respondemos por email lo antes posible.
                        </p>
                      </div>
                    </div>
                  )}

                  <form onSubmit={handleSubmit} className="space-y-6">
                    <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
                      <label htmlFor="sitio">No completes este campo</label>
                      <input
                        id="sitio"
                        name="sitio"
                        type="text"
                        tabIndex={-1}
                        autoComplete="off"
                        value={formData.sitio}
                        onChange={handleChange}
                      />
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="nombre">Nombre completo *</Label>
                        <Input
                          id="nombre"
                          name="nombre"
                          autoComplete="name"
                          maxLength={120}
                          value={formData.nombre}
                          onChange={handleChange}
                          required
                          placeholder="Juan Pérez"
                          className="mt-1"
                        />
                      </div>
                      <div>
                        <Label htmlFor="telefono">Teléfono</Label>
                        <Input
                          id="telefono"
                          name="telefono"
                          autoComplete="tel"
                          maxLength={40}
                          type="tel"
                          value={formData.telefono}
                          onChange={handleChange}
                          placeholder="+54 11 1234-5678"
                          className="mt-1"
                        />
                      </div>
                    </div>

                    <div>
                      <Label htmlFor="email">Email *</Label>
                      <Input
                        id="email"
                        name="email"
                        autoComplete="email"
                        maxLength={254}
                        type="email"
                        value={formData.email}
                        onChange={handleChange}
                        required
                        placeholder="juan@ejemplo.com"
                        className="mt-1"
                      />
                    </div>

                    <div>
                      <Label htmlFor="asunto">Asunto *</Label>
                      <Input
                        id="asunto"
                        name="asunto"
                        maxLength={200}
                        value={formData.asunto}
                        onChange={handleChange}
                        required
                        placeholder="¿En qué podemos ayudarte?"
                        className="mt-1"
                      />
                    </div>

                    <div>
                      <Label htmlFor="mensaje">Mensaje *</Label>
                      <Textarea
                        id="mensaje"
                        name="mensaje"
                        maxLength={5000}
                        value={formData.mensaje}
                        onChange={handleChange}
                        required
                        rows={6}
                        placeholder="Contanos más sobre tu consulta..."
                        className="mt-1"
                      />
                    </div>

                    {error && (
                      <div role="alert" className="p-4 bg-destructive/10 border border-destructive/25 rounded-lg space-y-2">
                        <p className="text-destructive-text font-medium">{error}</p>
                        <p className="text-sm text-foreground">
                          Lo que escribiste sigue acá. También podés escribirnos por{" "}
                          <a href={whatsappConTexto} target="_blank" rel="noopener noreferrer" className="font-medium underline">
                            WhatsApp
                          </a>{" "}
                          o a{" "}
                          <a href={mailtoConTexto} className="font-medium underline">
                            {CONTACT_EMAIL}
                          </a>
                          .
                        </p>
                      </div>
                    )}

                    <Button type="submit" size="lg" className="w-full gap-2" disabled={loading}>
                      {loading ? (
                        <>
                          <AroCarga className="h-4 w-4 text-white" />
                          Enviando...
                        </>
                      ) : (
                        <>
                          <Send className="h-4 w-4" />
                          Enviar mensaje
                        </>
                      )}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </div>

            {/* Additional Info */}
            <div className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Horarios de atención</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-start gap-3">
                    <Clock className="h-5 w-5 text-muted-foreground mt-0.5" />
                    <div>
                      <p className="font-medium text-foreground">Lunes a viernes</p>
                      <p className="text-sm text-muted-foreground">9:00 AM - 6:00 PM (ART)</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <Clock className="h-5 w-5 text-muted-foreground mt-0.5" />
                    <div>
                      <p className="font-medium text-foreground">Fin de semana</p>
                      <p className="text-sm text-muted-foreground">Cerrado</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Ubicación</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-start gap-3">
                    <MapPin className="h-5 w-5 text-muted-foreground mt-0.5" />
                    <div>
                      <p className="text-foreground">Buenos Aires, Argentina</p>
                      <p className="text-sm text-muted-foreground mt-1">
                        Servicio disponible en toda Latinoamérica
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-primary/5 border-primary/20">
                <CardContent className="pt-6">
                  <h3 className="font-semibold text-foreground mb-2">
                    ¿Necesitás ayuda inmediata?
                  </h3>
                  <p className="text-sm text-muted-foreground mb-4">
                    Consultá nuestra sección de preguntas frecuentes o empezá una
                    prueba gratuita.
                  </p>
                  <div className="space-y-2">
                    <Button variant="outline" className="w-full" asChild>
                      <Link href="/#faq">Ver preguntas frecuentes</Link>
                    </Button>
                    <Button className="w-full" asChild>
                      <Link href="/registro">Probar gratis</Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t bg-card py-8">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          <p className="text-center text-muted-foreground">
            © {new Date().getFullYear()} STApp. Todos los derechos reservados.
          </p>
        </div>
      </footer>
      <WhatsAppFloat />
    </div>
  )
}
