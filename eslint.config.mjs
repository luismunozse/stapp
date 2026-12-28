import nextConfig from "eslint-config-next";

// Piso tipográfico de 12 px (auditoría UX §2.3): text-[8px]…text-[11px] y los
// equivalentes en rem (< 0.75rem) no se leen bien en el mostrador ni en el
// celular. Se usa `text-xs` (12 px) o `.text-caption-mobile`.
const TEXTO_CHICO = /(?:^|[\s"'`:])text-\[(?:(?:[0-9]|1[01])(?:\.\d+)?px|0?\.(?:[0-6]\d*|7(?:[0-4]\d*)?)rem)\]/;

// Palabras que nunca van en un texto visible (pasada de copy, auditoría UX
// punto 19). Solo entran las que no tienen un uso correcto: "cotización", por
// ejemplo, no está porque es la palabra justa para el tipo de cambio. Se
// comparan con mayúscula inicial para no chocar con columnas de la base
// ("telefono, direccion" en un select) ni con identificadores.
const PALABRAS_PROHIBIDAS = [
  { re: /\bPremium\b/, en_su_lugar: "Profesional (el plan se llama así)" },
  { re: /\bNumero\b/, en_su_lugar: "Número" },
  { re: /\bTecnico\b/, en_su_lugar: "Técnico" },
  { re: /\bTelefono\b/, en_su_lugar: "Teléfono" },
  { re: /\bDireccion\b/, en_su_lugar: "Dirección" },
  { re: /\bDescripcion\b/, en_su_lugar: "Descripción" },
  { re: /\bInformacion\b/, en_su_lugar: "Información" },
  { re: /\bConfiguracion\b/, en_su_lugar: "Configuración" },
  { re: /\bIngrese\b/, en_su_lugar: "Ingresá (la app habla de vos)" },
  { re: /\bSeleccione\b/, en_su_lugar: "Seleccioná / Elegí" },
  { re: /\bHaga clic\b/, en_su_lugar: "Hacé clic / Tocá" },
  { re: /\bPresione\b/, en_su_lugar: "Presioná / Tocá" },
  { re: /\bIntente\b/, en_su_lugar: "Intentá / Probá" },
  { re: /\bVerifique\b/, en_su_lugar: "Verificá / Revisá" },
  { re: /\bContacte\b/, en_su_lugar: "Contactá / Escribinos" },
  { re: /\b[Tt]ienes\b/, en_su_lugar: "tenés (la app habla de vos)" },
  { re: /\b[Pp]uedes\b/, en_su_lugar: "podés (la app habla de vos)" },
  { re: /\bDesea\b/, en_su_lugar: "Querés" },
  { re: /\bIntenta\b/, en_su_lugar: "Intentá / Probá" },
  { re: /\bElige\b/, en_su_lugar: "Elegí" },
  { re: /\bSelecciona\b/, en_su_lugar: "Seleccioná / Elegí" },
  { re: /\bCodigo\b/, en_su_lugar: "Código" },
  { re: /\bRecepcion\b/, en_su_lugar: "Recepción" },
  { re: /\bDiagnostico\b/, en_su_lugar: "Diagnóstico" },
  { re: /\bNotificacion\b/, en_su_lugar: "Notificación" },
  { re: /\bContrasena\b/, en_su_lugar: "Contraseña" },
  { re: /\bItems\b/, en_su_lugar: "Ítems" },
]

// Campos de plata. `type="number"` lee "15.000" como 15 y no acepta la coma en
// todos los teléfonos: así se guardaban precios mil veces más chicos.
const CAMPO_DE_PLATA = /precio|monto|costo|importe|total|se[ñn]a(?:$|[^a-z])|saldo|presupuesto|efectivo/i;
const NO_ES_PLATA = /porcentaje|pct|percent|cantidad|ocurrencias|dias|meses|cuotas/i;

const stappPlugin = {
  rules: {
    "montos-con-money-input": {
      meta: {
        type: "problem",
        docs: { description: "Los campos de plata usan <MoneyInput>, no type=\"number\"" },
        messages: {
          monto:
            "Campo de plata con type=\"number\": \"15.000\" se guarda como 15. Usá <MoneyInput> (components/ui/money-input).",
        },
        schema: [],
      },
      create(context) {
        const atributo = (node, nombre) => {
          const a = node.attributes.find((x) => x.type === "JSXAttribute" && x.name.name === nombre);
          return a?.value ? context.sourceCode.getText(a.value) : "";
        };
        return {
          JSXOpeningElement(node) {
            if (atributo(node, "type") !== '"number"') return;
            const nombres = ["id", "name", "aria-label", "value"].map((n) => atributo(node, n)).join(" ");
            const registro = node.attributes
              .filter((a) => a.type === "JSXSpreadAttribute")
              .map((a) => context.sourceCode.getText(a).match(/register\(\s*[`"']([^`"']+)/)?.[1] ?? "")
              .join(" ");
            const campo = `${nombres} ${registro}`;
            if (CAMPO_DE_PLATA.test(campo) && !NO_ES_PLATA.test(campo)) {
              context.report({ node, messageId: "monto" });
            }
          },
        };
      },
    },
    "campo-sin-nombre": {
      meta: {
        type: "problem",
        docs: { description: "Todo campo tiene un nombre que se pueda leer en voz alta" },
        messages: {
          sinNombre:
            "<{{campo}}> sin nombre: con lector de pantalla se escucha \"editar texto\" y nada más. Unilo a su <Label htmlFor> con id, o poné aria-label (el placeholder no alcanza: se borra al escribir).",
          idSuelto:
            "<{{campo}}> tiene id pero ningún <Label htmlFor> de este archivo lo nombra. Agregá el htmlFor o un aria-label.",
        },
        schema: [],
      },
      create(context) {
        const CAMPOS = new Set([
          "Input", "Textarea", "MoneyInput", "SelectTrigger", "Switch", "Checkbox", "input", "textarea", "select",
        ]);
        const NOMBRAN = new Set(["aria-label", "aria-labelledby", "label", "title"]);
        const fuente = context.sourceCode.getText();
        const dueño = (nodo) => {
          for (let p = nodo.parent.parent; p; p = p.parent) {
            if (p.type === "JSXAttribute") return false;
            if (p.type === "JSXElement" && /^label$/i.test(p.openingElement.name.name ?? "")) return true;
          }
          return false;
        };
        return {
          JSXOpeningElement(node) {
            const campo = node.name.name;
            if (!CAMPOS.has(campo)) return;
            const attrs = new Map();
            for (const a of node.attributes) {
              if (a.type === "JSXSpreadAttribute") attrs.set("...", context.sourceCode.getText(a.argument));
              else attrs.set(a.name.name, a.value);
            }
            // {...register("x")} trae name y ref, no un nombre para leer.
            if (attrs.has("...") && !/register\(/.test(attrs.get("..."))) return;
            if ([...NOMBRAN].some((n) => attrs.has(n)) || dueño(node)) return;
            const tipo = attrs.get("type")?.value;
            if (["hidden", "submit", "button"].includes(tipo)) return;
            const clases = String(attrs.get("className")?.value ?? "");
            if (attrs.has("aria-hidden") || /(?:^|\s)hidden(?:\s|$)/.test(clases)) return;
            const id = attrs.get("id");
            if (!id) return context.report({ node, messageId: "sinNombre", data: { campo } });
            const texto = context.sourceCode.getText(id);
            // Un componente que recibe el id por prop: el Label está en quien lo usa.
            if (texto === "{id}") return;
            const literal = id.type === "Literal" ? id.value : null;
            const nombrado = literal === null
              ? fuente.includes(`htmlFor=${texto}`)
              : fuente.includes(`htmlFor="${literal}"`) || new RegExp(`htmlFor=\\{[^}]*"${literal}"`).test(fuente);
            if (!nombrado) context.report({ node, messageId: "idSuelto", data: { campo } });
          },
        };
      },
    },
    "boton-sin-nombre": {
      meta: {
        type: "problem",
        docs: { description: "Un botón o enlace de solo ícono lleva nombre" },
        messages: {
          sinNombre:
            "<{{boton}}> de solo ícono sin nombre. Usá <IconButton label>, o aria-label.",
          escondido:
            "<{{boton}}>: el texto con \"hidden\" en el celular también se esconde para el lector de pantalla. Usá \"sr-only sm:not-sr-only\".",
        },
        schema: [],
      },
      create(context) {
        const BOTONES = new Set(["Button", "button", "a", "Link", "TabsTrigger"]);
        const NOMBRAN = ["aria-label", "aria-labelledby", "title", "aria-hidden"];
        const atributos = (el) => el.openingElement.attributes;
        const nombrado = (el) =>
          atributos(el).some((a) => a.type === "JSXSpreadAttribute" || NOMBRAN.includes(a.name.name));
        // "texto" si hay algo para leer, "escondido" si solo hay texto con hidden, "nada" si son íconos.
        const contenido = (hijos) => {
          let peor = "nada";
          for (const h of hijos) {
            let r = "nada";
            if (h.type === "JSXText") r = h.value.trim() ? "texto" : "nada";
            else if (h.type === "JSXFragment") r = contenido(h.children);
            else if (h.type === "JSXExpressionContainer") {
              const e = h.expression;
              if (e.type === "JSXEmptyExpression") r = "nada";
              else if (e.type === "ConditionalExpression") r = contenido([e.consequent, e.alternate]);
              else if (e.type === "LogicalExpression") r = contenido([e.right]);
              else r = "texto";
            } else if (h.type === "JSXElement") {
              const nombre = h.openingElement.name.name;
              const clase = String(atributos(h).find((a) => a.name?.name === "className")?.value?.value ?? "");
              if (h.openingElement.selfClosing) {
                // Un <img> se lee por su alt; un componente sin contenido es un ícono.
                // Los logos escriben el nombre del negocio.
                r = /Logo$/.test(nombre) || atributos(h).some((a) => ["alt", "label", "aria-label"].includes(a.name?.name))
                  ? "texto" : "nada";
              } else r = contenido(h.children);
              if (r === "texto" && /(?:^|\s)hidden(?:\s|$)/.test(clase)) r = "escondido";
              if (r === "nada" && (nombrado(h) || atributos(h).some((a) => a.name?.name === "label"))) r = "texto";
            } else if (h.type === "Literal") r = h.value === null ? "nada" : "texto";
            else r = "texto";
            if (r === "texto") return "texto";
            if (r === "escondido") peor = "escondido";
          }
          return peor;
        };
        return {
          JSXElement(node) {
            const boton = node.openingElement.name.name;
            if (!BOTONES.has(boton) || node.openingElement.selfClosing || nombrado(node)) return;
            // <Button aria-label asChild><Link>…</Link></Button>: el nombre baja al enlace.
            const padre = node.parent;
            if (padre?.type === "JSXElement" && nombrado(padre) && atributos(padre).some((a) => a.name?.name === "asChild")) return;
            const que = contenido(node.children);
            if (que === "nada") context.report({ node: node.openingElement, messageId: "sinNombre", data: { boton } });
            else if (que === "escondido") context.report({ node: node.openingElement, messageId: "escondido", data: { boton } });
          },
        };
      },
    },
    "respuesta-sin-controlar": {
      meta: {
        type: "problem",
        docs: { description: "Prohíbe leer el cuerpo de un fetch sin mirar si salió bien" },
        messages: {
          sinControlar:
            "fetch() no falla con un 403 o un 500: el cuerpo { error } se toma por los datos y la pantalla dice que no hay nada. Usá leerApi/pedirApi (lib/pedir-api) o mirá res.ok.",
        },
        schema: [],
      },
      create(context) {
        // fetch(...).then((res) => res.json())
        return {
          CallExpression(node) {
            const c = node.callee;
            if (c.type !== "MemberExpression" || c.property.name !== "then") return;
            if (c.object.type !== "CallExpression" || c.object.callee.name !== "fetch") return;
            const fn = node.arguments[0];
            if (fn?.type !== "ArrowFunctionExpression" || fn.body.type !== "CallExpression") return;
            const lee = fn.body.callee;
            if (lee.type === "MemberExpression" && lee.property.name === "json" && lee.object.name === fn.params[0]?.name) {
              context.report({ node: fn, messageId: "sinControlar" });
            }
          },
        };
      },
    },
    "palabras-prohibidas": {
      meta: {
        type: "suggestion",
        docs: { description: "Prohíbe palabras fuera del tono de STApp en textos visibles" },
        messages: {
          prohibida: "\"{{palabra}}\" no va en un texto de STApp: usá {{en_su_lugar}}.",
        },
        schema: [],
      },
      create(context) {
        const revisar = (node, texto) => {
          if (typeof texto !== "string" || texto.length === 0) return;
          for (const { re, en_su_lugar } of PALABRAS_PROHIBIDAS) {
            const m = texto.match(re);
            if (m) {
              context.report({ node, messageId: "prohibida", data: { palabra: m[0], en_su_lugar } });
              return;
            }
          }
        };
        return {
          Literal: (node) => {
            if (node.parent?.type === "ImportDeclaration" || node.parent?.type === "ExportAllDeclaration") return;
            revisar(node, node.value);
          },
          TemplateElement: (node) => revisar(node, node.value.cooked ?? node.value.raw),
          JSXText: (node) => revisar(node, node.value),
        };
      },
    },
    "boton-dentro-de-enlace": {
      meta: {
        type: "problem",
        docs: { description: "Prohíbe un botón adentro de un enlace" },
        messages: {
          anidado:
            "Un botón dentro de un enlace son dos paradas de Tab para la misma acción. Usá <Button asChild><Link>…</Link></Button> o <IconButton href>. Si es una tarjeta con botones propios, el enlace va en el título (EnlaceFila).",
        },
        schema: [],
      },
      create(context) {
        const ENLACES = new Set(["Link", "a", "EnlaceFila"]);
        const BOTONES = new Set(["Button", "IconButton", "button"]);
        return {
          JSXOpeningElement(node) {
            if (!BOTONES.has(node.name.name)) return;
            for (let p = node.parent.parent; p; p = p.parent) {
              // Lo que se pasa por una prop se dibuja en otro lado.
              if (p.type === "JSXAttribute") return;
              if (p.type === "JSXElement" && ENLACES.has(p.openingElement.name.name)) {
                context.report({ node, messageId: "anidado" });
                return;
              }
            }
          },
        };
      },
    },
    "texto-minimo-12px": {
      meta: {
        type: "suggestion",
        docs: { description: "Prohíbe clases de texto menores a 12 px" },
        messages: {
          chico:
            "Texto menor a 12 px ({{clase}}). Usá `text-xs` (12 px) o `.text-caption-mobile`; si el chip no entra, ajustá el layout (truncate, leading-none) en vez de achicar la letra.",
        },
        schema: [],
      },
      create(context) {
        const revisar = (node, texto) => {
          if (typeof texto !== "string") return;
          const m = texto.match(TEXTO_CHICO);
          if (m) {
            context.report({ node, messageId: "chico", data: { clase: m[0].replace(/^[\s"'`:]/, "") } });
          }
        };
        return {
          Literal: (node) => revisar(node, node.value),
          TemplateElement: (node) => revisar(node, node.value.raw),
        };
      },
    },
    "texto-con-transparencia": {
      meta: {
        type: "problem",
        docs: { description: "Prohíbe texto con transparencia sobre los colores que no la aguantan" },
        messages: {
          transparente:
            "\"{{clase}}\" queda por debajo de 4,5 de contraste. Usá el color entero; para restarle peso, font-normal o tachado.",
        },
        schema: [],
      },
      create(context) {
        const TRANSPARENTE = /(?:^|[\s"'`:])(text-(?:muted-foreground|primary-foreground|primary|(?:destructive|success|warning|info)-text)\/\d+)/;
        const revisar = (node, texto) => {
          const m = typeof texto === "string" && texto.match(TRANSPARENTE);
          if (!m) return;
          let p = node.parent;
          while (p && p.type !== "JSXOpeningElement") p = p.parent;
          // Un componente sin contenido es un ícono o un adorno, no texto.
          if (p?.selfClosing) return;
          context.report({ node, messageId: "transparente", data: { clase: m[1] } });
        };
        return {
          Literal: (node) => revisar(node, node.value),
          TemplateElement: (node) => revisar(node, node.value.raw),
        };
      },
    },
  },
};

const eslintConfig = [
  ...nextConfig,
  {
    // Los worktrees son checkouts completos de la app: sin ignorarlos, `eslint .`
    // desde la raiz lintea el proyecto entero una vez por worktree y en la
    // practica nunca termina. Cada worktree se lintea a si mismo cuando se corre
    // el script desde adentro.
    ignores: [
      "android/**",
      ".worktrees/**",
      ".claude/worktrees/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  {
    files: ["app/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}", "hooks/**/*.{ts,tsx}"],
    // Tickets térmicos: se imprimen en papel de 58/80 mm, no son texto de pantalla.
    ignores: ["components/ordenes/thermal-print-*.tsx", "**/__tests__/**", "**/*.test.{ts,tsx}"],
    plugins: { stapp: stappPlugin },
    rules: {
      "stapp/texto-minimo-12px": "error",
      "stapp/texto-con-transparencia": "error",
      "stapp/palabras-prohibidas": "error",
      "stapp/montos-con-money-input": "error",
      "stapp/campo-sin-nombre": "error",
      "stapp/boton-sin-nombre": "error",
      "stapp/respuesta-sin-controlar": "error",
      // Un solo indicador de carga en todo el sistema.
      "no-restricted-imports": ["error", {
        paths: [{
          name: "lucide-react",
          importNames: ["Loader2", "LoaderCircle", "Loader2Icon", "LoaderCircleIcon"],
          message: "Usá Spinner o AroCarga (components/ui/spinner), o STAppSpinner para esperas grandes.",
        }],
      }],
    },
  },
  {
    // Todo lo que se toca con el mouse se tiene que poder tocar con el teclado.
    // `Card` es un div: sin decírselo, la regla no lo mira.
    files: ["app/**/*.tsx", "components/**/*.tsx"],
    ignores: ["**/__tests__/**", "**/*.test.tsx"],
    plugins: { stapp: stappPlugin },
    settings: { "jsx-a11y": { components: { Card: "div", CardHeader: "div", CardContent: "div" } } },
    rules: {
      "jsx-a11y/click-events-have-key-events": "error",
      "stapp/boton-dentro-de-enlace": "error",
    },
  },
  {
    // Playwright fixtures receive a `use` callback parameter (test.extend API);
    // the react-hooks rule misreads those calls as React hook violations.
    files: ["e2e/**"],
    rules: {
      "react-hooks/rules-of-hooks": "off",
    },
  },
  {
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/immutability": "warn",
      // Reglas que eslint-plugin-react-hooks 7.1 (via eslint-config-next 16.4)
      // promovio a error. Quedan en warn como el resto del React Compiler
      // hasta corregir los casos existentes (comisiones-view, use-form-draft,
      // use-optimistic-mutation, webhook-events-card, devolucion-form).
      "react-hooks/refs": "warn",
      "react-hooks/use-memo": "warn",
      "react/no-unescaped-entities": "warn",
      "import/no-anonymous-default-export": "warn",
    },
  },
];

export default eslintConfig;
