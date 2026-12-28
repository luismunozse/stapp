import {
  Smartphone,
  Monitor,
  Tv,
  Tablet,
  Gamepad2,
  type LucideIcon,
} from "lucide-react"

export interface UseCase {
  slug: string
  title: string
  metaTitle: string
  metaDescription: string
  icon: LucideIcon
  heroTitle: string
  heroHighlight: string
  heroDescription: string
  // Resumen corto y de beneficio para las cards del índice de casos de uso.
  // Copy propio (no truncar heroDescription): sin cortes ni "...".
  cardDescription: string
  longIntro: string[]
  problems: string[]
  solutions: { title: string; description: string }[]
  workflow: { title: string; description: string }[]
  specificFeatures: { title: string; description: string }[]
  faqs: { question: string; answer: string }[]
  relatedSlugs: string[]
  keywords: string[]
}

export const useCases: UseCase[] = [
  {
    slug: "celulares",
    title: "Reparación de Celulares",
    metaTitle: "Software para Taller de Reparación de Celulares | STApp",
    metaDescription:
      "Sistema de gestión especializado para talleres de reparación de celulares. Órdenes de trabajo, seguimiento de reparaciones, inventario de repuestos y notificaciones por WhatsApp.",
    icon: Smartphone,
    heroTitle: "El software que tu taller de",
    heroHighlight: "reparación de celulares",
    heroDescription:
      "Gestioná órdenes de reparación de pantallas, baterías, placas y más. Documentá cada paso con fotos, controlá tu stock de repuestos y mantené a tus clientes informados por WhatsApp.",
    cardDescription:
      "Órdenes, repuestos y avisos por WhatsApp para tu taller de celulares. Cada reparación bajo control, de la recepción a la entrega.",
    longIntro: [
      "Los talleres de reparación de celulares manejan un volumen alto de órdenes con tiempos cortos y márgenes ajustados. Un iPhone con pantalla rota a la mañana, un Samsung con batería inflada al mediodía, tres Motorola con problemas de carga por la tarde. Todo pasa rápido y cada equipo tiene un dueño impaciente esperando novedades. Sin un sistema, terminás anotando en una planilla, perdiéndote entre mensajes de WhatsApp y rogando que no se confunda un repuesto con otro.",
      "STApp fue pensado específicamente para esta realidad. Registrás el equipo en menos de un minuto, asignás técnico, seleccionás el tipo de falla desde una lista preconfigurada que podés ajustar (no enciende, pantalla rota, no carga, batería que dura poco, cámara, micrófono) y el cliente recibe automáticamente un link para seguir su reparación en tiempo real. Menos llamadas, menos fricciones, más equipos terminados por día.",
    ],
    problems: [
      "Perdés el rastro de qué equipo está en qué estado",
      "Los clientes llaman todo el tiempo preguntando si su celular está listo",
      "No sabés cuántos repuestos te quedan hasta que te faltan",
      "Los presupuestos los hacés en papel o por WhatsApp sin registro",
    ],
    solutions: [
      {
        title: "Estados en tiempo real",
        description:
          "Cada orden tiene un estado claro: recibido, en diagnóstico, esperando repuesto, en reparación, listo, entregado. Vos y tu equipo saben exactamente qué pasa con cada equipo.",
      },
      {
        title: "Fotos por etapa",
        description:
          "Fotografiá el celular al recibirlo, durante la reparación y antes de entregarlo. Evidencia visual que te protege ante cualquier reclamo.",
      },
      {
        title: "Alertas de stock bajo",
        description:
          "Configurá el mínimo de cada repuesto (pantallas, baterías, flex, etc.) y recibí alertas automáticas antes de quedarte sin stock.",
      },
      {
        title: "Notificaciones WhatsApp",
        description:
          "Tu cliente recibe un mensaje automático cuando su equipo está listo. Sin llamadas, sin mensajes manuales.",
      },
    ],
    workflow: [
      {
        title: "Recepción con fotos",
        description:
          "Fotografiás el equipo al ingresar, marcás golpes y rayones sobre un dibujo del celular, y el cliente firma la ficha de ingreso en la pantalla. Todo queda asentado con fecha y evitás discusiones al retirar.",
      },
      {
        title: "Diagnóstico y presupuesto",
        description:
          "Registrás la falla detectada, cargás los repuestos desde tu catálogo (pantallas, baterías, flex de carga) y enviás el presupuesto por WhatsApp en un click. El cliente lo aprueba con firma digital o lo rechaza contando el motivo.",
      },
      {
        title: "Aprobación y reparación",
        description:
          "Cuando el cliente aprueba, la orden pasa a 'en reparación' y el técnico asignado la ve en su panel. Si hace falta un repuesto pedido, queda en 'esperando repuesto' con ETA visible para el cliente.",
      },
      {
        title: "Control de calidad",
        description:
          "Antes de marcarlo como reparado, sacás una foto del equipo terminado y anotás en la bitácora de la orden qué probaste: táctil, carga, señal, cámara, altavoz. Cada nota queda con fecha y autor.",
      },
      {
        title: "Entrega y garantía",
        description:
          "El cliente firma el retiro digitalmente y recibe por WhatsApp el comprobante de la orden y el link donde ve su garantía con fecha de vencimiento. Si vuelve dentro del período cubierto, ya tenés todo documentado.",
      },
    ],
    specificFeatures: [
      {
        title: "Catálogo por marca y modelo",
        description:
          "Cargás una vez el catálogo de pantallas para iPhone 13, batería de Samsung A54, flex de carga de Xiaomi Redmi 12, y en la orden los buscás por nombre o código. Al entregar el equipo, el sistema descuenta el stock automáticamente.",
      },
      {
        title: "Servicios con precio por modelo",
        description:
          "Cargás una sola vez el cambio de pantalla, con un precio para cada modelo. Cuando lo sumás a la orden de un iPhone 12, el sistema elige solo el precio que corresponde a ese equipo.",
      },
      {
        title: "Liberaciones y trabajos de software",
        description:
          "Cargás liberaciones, desbloqueos o recupero de patrones olvidados en tu lista de servicios, con su precio y su duración estimada, y los sumás a la orden como cualquier otro trabajo.",
      },
      {
        title: "Firma digital de recepción y retiro",
        description:
          "Evidencia legal del estado del equipo al ingresar y al entregar. Crítico ante un reclamo donde el cliente dice que el rayón no estaba, o que el equipo salió con más daños que los que tenía.",
      },
    ],
    faqs: [
      {
        question: "¿Puedo usar STApp si tengo un taller de celulares chico con un solo técnico?",
        answer:
          "Sí, el plan inicial está pensado para talleres de 1 a 2 personas. Podés cargar órdenes, llevar stock de los repuestos más comunes (pantallas, baterías, flex) y mandarle al cliente el link para seguir su reparación, sin pagar funciones que no vas a usar. Cuando sumás técnicos o querés que los avisos de WhatsApp salgan solos, pasás al plan Profesional sin perder nada de lo que cargaste.",
      },
      {
        question: "¿Cómo funciona el seguimiento por WhatsApp para mis clientes?",
        answer:
          "Al cargar una orden, el cliente recibe un mensaje con un link único. En ese link ve el estado actualizado (recibido, en diagnóstico, esperando repuesto, listo), el presupuesto pendiente de aprobación y el detalle del trabajo. Con el plan Profesional los avisos salen solos en cada cambio de estado; si no, los enviás vos a mano.",
      },
      {
        question: "¿Puedo cargar mi catálogo de repuestos actual al sistema?",
        answer:
          "Sí. Los cargás uno por uno desde el panel o importás desde una planilla Excel/CSV con código, nombre, categoría, tipo de equipo, stock, costo, precio de venta y proveedor. Después el sistema te avisa cuando algún repuesto cae bajo el mínimo que vos definiste, así nunca más se te escapa un pedido de pantallas de iPhone.",
      },
      {
        question: "¿Qué pasa si el cliente viene a retirar y el equipo no está 100% listo?",
        answer:
          "Antes de eso ya recibió por WhatsApp la notificación de 'listo para retirar', así que no va a venir en blanco. Si igual pasa, en el panel del técnico ves el estado exacto, qué falta y podés avisarle en el momento cuánto más va a demorar, con evidencia visual del paso en que está.",
      },
      {
        question: "¿Sirve para manejar liberaciones y cuentas iCloud además de reparaciones físicas?",
        answer:
          "Sí. Los cargás en tu lista de servicios (liberación, desbloqueo, recupero de patrón), cada uno con su precio y su duración estimada, y los sumás a la orden solos o junto con una reparación física. Todo queda en el mismo historial del cliente, con el detalle de cada trabajo.",
      },
    ],
    relatedSlugs: ["tablets", "computadoras"],
    keywords: [
      "software reparación celulares",
      "sistema taller celulares",
      "gestión reparaciones celulares",
      "órdenes de trabajo celulares",
      "software taller de celulares",
      "inventario repuestos celulares",
    ],
  },
  {
    slug: "computadoras",
    title: "Reparación de Computadoras",
    metaTitle: "Software para Servicio Técnico de Computadoras | STApp",
    metaDescription:
      "Sistema de gestión para talleres de reparación de computadoras, notebooks y laptops. Control de órdenes, presupuestos, inventario de componentes y seguimiento de garantías.",
    icon: Monitor,
    heroTitle: "Gestión completa para tu servicio técnico de",
    heroHighlight: "computadoras",
    heroDescription:
      "Administrá reparaciones de PCs, notebooks y laptops. Desde el diagnóstico hasta la entrega con firma digital, todo queda documentado y trazable.",
    cardDescription:
      "Diagnósticos documentados, presupuestos detallados y garantías con vencimiento para PCs, notebooks y laptops.",
    longIntro: [
      "Reparar computadoras no es lo mismo que reparar celulares. Un diagnóstico puede llevar horas: test de memoria, chequeo de disco con SMART, revisar temperaturas, armar un presupuesto con cada repuesto y cada trabajo por separado (el SSD, el formateo, la limpieza). El cliente quiere saber qué está pagando antes de decidir, y vos necesitás que ese historial quede registrado para defender tu trabajo si algo falla meses después.",
      "STApp para servicio técnico de PC y notebooks te da checklists de diagnóstico reutilizables, presupuestos detallados que el cliente aprueba con firma digital, y control de la garantía de cada reparación. Si dentro de 6 meses vuelve con un disco que cambiaste, sabés al instante qué se instaló, cuándo y si está cubierto, sin revolver papeles ni planillas sueltas.",
    ],
    problems: [
      "Las reparaciones de computadoras llevan más tiempo y es difícil hacer seguimiento",
      "Necesitás registrar diagnósticos detallados con múltiples componentes",
      "Los presupuestos se complican cuando hay varios repuestos y trabajos",
      "Las garantías de componentes instalados se pierden sin un sistema",
    ],
    solutions: [
      {
        title: "Checklists de diagnóstico",
        description:
          "Creá checklists personalizados para cada tipo de equipo. RAM, disco, placa madre, fuente: todo queda registrado en la orden.",
      },
      {
        title: "Presupuestos detallados",
        description:
          "Armá presupuestos profesionales con cada repuesto y cada servicio por separado. Tu cliente los ve y los aprueba con firma digital.",
      },
      {
        title: "Control de garantías",
        description:
          "Registrá la garantía de cada reparación: días, qué cubre y qué no. Ves cuáles están por vencer y llevás el historial completo.",
      },
      {
        title: "Historial por cliente",
        description:
          "Cada cliente tiene su historial completo: qué equipos trajo, reparaciones anteriores, componentes cambiados y estados. Ideal para clientes recurrentes.",
      },
    ],
    workflow: [
      {
        title: "Ingreso con checklist",
        description:
          "Seleccionás el tipo de equipo (PC de escritorio, notebook, all-in-one) y el sistema te carga un checklist de revisión inicial: encendido, pantalla, teclado, puertos USB, red. Nada queda fuera porque el técnico olvidó mirarlo.",
      },
      {
        title: "Diagnóstico técnico documentado",
        description:
          "El técnico carga resultados de tests (memoria, disco con SMART, temperaturas de CPU y GPU) y detecta los componentes a reemplazar. Queda todo escrito para que el cliente sepa exactamente qué se revisó.",
      },
      {
        title: "Presupuesto detallado",
        description:
          "Cargás cada repuesto y cada servicio con su precio, y el sistema suma el total. El cliente lo recibe por WhatsApp o correo y lo aprueba con firma digital.",
      },
      {
        title: "Reparación con trazabilidad",
        description:
          "Cambiás componentes, instalás sistema operativo, configurás programas; cada paso queda registrado con nombre del técnico y hora. Evidencia útil si el equipo vuelve con un problema.",
      },
      {
        title: "Entrega con garantía",
        description:
          "El cliente se lleva la PC con su garantía: cuántos días dura y si cubre el repuesto, la mano de obra o las dos cosas. Si vuelve, en la orden ves si todavía está dentro del período cubierto.",
      },
    ],
    specificFeatures: [
      {
        title: "Plantillas de diagnóstico reutilizables",
        description:
          "Creá plantillas para PCs de escritorio, notebooks, all-in-one y servidores. El técnico las carga en un click y tilda lo revisado en lugar de escribir todo desde cero en cada orden.",
      },
      {
        title: "Repuesto original o alternativo",
        description:
          "Marcás en cada repuesto del presupuesto si es original o alternativo, y el cliente lo ve aclarado antes de aprobar. Sabe qué está pagando y no hay discusiones después por la calidad de la pieza.",
      },
      {
        title: "Garantía con alcance claro",
        description:
          "Al entregar definís los días, si cubre repuesto, mano de obra o ambos, y qué queda afuera: golpes, humedad o equipo abierto por terceros. Sale todo en el comprobante de entrega.",
      },
      {
        title: "Clientes empresariales",
        description:
          "Cargás el cliente como empresa, con sus sectores, recibís varios equipos en un solo ingreso y llevás su cuenta corriente, con un resumen en PDF del período que elijas.",
      },
    ],
    faqs: [
      {
        question: "¿Puedo registrar trabajos de formateo e instalación además de reparaciones físicas?",
        answer:
          "Sí. Cargás cada trabajo en tu lista de servicios (formateo, instalación de Office, recuperación de datos, limpieza y mantenimiento), con su precio y su duración estimada, y lo sumás a la orden solo o junto con repuestos. Todo entra en el historial del cliente.",
      },
      {
        question: "¿Qué ve el cliente cuando le mando un presupuesto?",
        answer:
          "Ve cada repuesto y cada servicio con su precio, si el repuesto es original o alternativo, la garantía que ofrecés y el total. Lo recibe por WhatsApp o correo y lo aprueba con firma digital, o lo rechaza contando el motivo. Queda registrado qué aprobó y cuándo.",
      },
      {
        question: "¿Sirve para PCs de empresas con contratos de mantenimiento?",
        answer:
          "Sí, para el trabajo de todos los días: cargás el cliente como empresa, con sus sectores, recibís varios equipos en un solo ingreso y llevás su cuenta corriente, con un resumen en PDF por período. El abono mensual lo facturás vos: el sistema no lo genera solo.",
      },
      {
        question: "¿El sistema lleva historial por equipo aunque cambie el cliente?",
        answer:
          "Sí, si cargás el número de serie en la orden (el campo se activa en la configuración del tipo de equipo). Si un cliente le vende la PC a otro y el nuevo dueño vuelve al taller, buscás ese número y aparecen todas sus órdenes: qué se reparó, qué componentes se cambiaron y qué garantía tuvo cada trabajo.",
      },
      {
        question: "¿Puedo controlar las garantías de los componentes que instalo?",
        answer:
          "Sí. En la orden queda qué componente instalaste y la garantía que diste, con sus días y su alcance. Si el cliente vuelve, ves si está dentro del período cubierto y registrás el reclamo. Y si lo que falló fue la pieza, también seguís el reclamo a tu proveedor.",
      },
    ],
    relatedSlugs: ["electronicos", "celulares"],
    keywords: [
      "software servicio técnico computadoras",
      "sistema reparación computadoras",
      "gestión taller computadoras",
      "software reparación notebooks",
      "servicio técnico PC",
      "sistema órdenes computadoras",
    ],
  },
  {
    slug: "electronicos",
    title: "Reparación de Electrónicos",
    metaTitle: "Software para Taller de Reparación de Electrónicos | STApp",
    metaDescription:
      "Sistema de gestión para talleres de reparación de dispositivos electrónicos: tablets, consolas, audio y más. Órdenes de trabajo, inventario y cobros en un solo lugar.",
    icon: Tv,
    heroTitle: "El sistema para talleres de",
    heroHighlight: "electrónicos y dispositivos",
    heroDescription:
      "Tablets, consolas, equipos de audio, cámaras: si lo reparás, STApp lo gestiona. Un solo sistema flexible para cualquier tipo de dispositivo electrónico.",
    cardDescription:
      "Un solo sistema flexible para cualquier electrónico: órdenes a medida, stock por categorías libres y reportes por rubro.",
    longIntro: [
      "Los talleres de electrónica general (microondas, equipos de audio, TVs, cámaras, monitores, pequeños electrodomésticos) enfrentan un desafío distinto a los talleres de un solo tipo de dispositivo: cada equipo que entra es diferente, cada marca usa componentes propios y los repuestos van desde capacitores sueltos hasta plaquetas completas. Los software pensados para un vertical específico te fuerzan a encajar tu realidad en formatos cerrados.",
      "STApp te permite gestionar esa variedad sin casarte con un formato rígido. Creás tipos de dispositivo con campos propios (un microondas lleva magnetrón y plato giratorio; un amplificador lleva transistores de salida y relés), organizás el stock por categorías libres y tenés reportes que te dicen qué tipo de equipo te genera más ingresos y cuál lleva más tiempo. Ideal para talleres generalistas que no encajan en software hecho para un solo vertical.",
    ],
    problems: [
      "Cada dispositivo es diferente y necesitás flexibilidad en las órdenes",
      "Manejás muchos tipos de repuestos distintos y es difícil organizarlos",
      "Los clientes traen equipos variados y querés un historial unificado",
      "No encontrás un sistema que se adapte a tu tipo de taller",
    ],
    solutions: [
      {
        title: "Órdenes flexibles",
        description:
          "Campos personalizables para cualquier tipo de dispositivo. Agregá marca, modelo, número de serie y detalles específicos de cada equipo.",
      },
      {
        title: "Inventario por categorías",
        description:
          "Organizá repuestos por categoría, tipo de dispositivo o proveedor. Encontrá lo que necesitás al instante sin importar la variedad.",
      },
      {
        title: "Un solo sistema",
        description:
          "No necesitás un software distinto para cada tipo de reparación. STApp se adapta a celulares, tablets, consolas, PCs y cualquier electrónico.",
      },
      {
        title: "Reportes por categoría",
        description:
          "Sabé qué tipos de equipo generan más ingresos, cuáles llevan más tiempo y qué fallas se repiten más en tu taller.",
      },
    ],
    workflow: [
      {
        title: "Recepción del equipo",
        description:
          "Seleccionás o creás el tipo de dispositivo (TV LED, microondas, consola de sonido, proyector) y el sistema te pide los datos específicos de ese tipo. Nada de campos vacíos ni irrelevantes.",
      },
      {
        title: "Diagnóstico por escrito",
        description:
          "El técnico anota en la orden lo que revisó y lo que encontró (la fuente, los bobinados, el comportamiento bajo carga) y suma fotos del interior. Queda guardado para consultarlo cuando entre un equipo similar.",
      },
      {
        title: "Búsqueda de repuestos",
        description:
          "Buscás en tu inventario por código de parte o por nombre; si el componente no está cargado, lo agregás como repuesto manual sin salir de la orden. No perdés tiempo volviendo al módulo de inventario.",
      },
      {
        title: "Reparación y test",
        description:
          "Reemplazás componentes, hacés la prueba de funcionamiento bajo carga real, documentás con fotos cuando hace falta. Crítico si después el cliente discute qué se hizo.",
      },
      {
        title: "Entrega con explicación",
        description:
          "Generás el comprobante que explica qué se cambió y por qué, con garantía sobre la reparación específica. El cliente se lleva un respaldo claro y el taller, la trazabilidad.",
      },
    ],
    specificFeatures: [
      {
        title: "Tipos de dispositivo personalizables",
        description:
          "No te casás con categorías cerradas: creás 'cafetera express', 'mezclador de DJ', 'proyector LED', 'plaqueta automotriz', lo que reparás, con los campos que te sirven.",
      },
      {
        title: "Stock con categorías libres",
        description:
          "Organizás el inventario como te convenga: por tipo de componente (capacitores, transistores, relés, integrados), por marca o como te resulte más claro. Después filtrás la lista por categoría, tipo de equipo o proveedor.",
      },
      {
        title: "Campos propios en la orden",
        description:
          "Sumás a cada tipo de equipo los datos que necesitás pedir, como potencia o tensión, para escribir o para elegir de una lista. Aparecen al recibir un equipo de ese tipo.",
      },
      {
        title: "Reportes por rubro",
        description:
          "Sabés cuánto ingresa a tu taller por audio, por microondas, por TVs, y cuánto tarda en promedio cada tipo de equipo. Decidís precios y qué trabajos priorizar con datos, no con intuición.",
      },
    ],
    faqs: [
      {
        question: "¿STApp sirve si reparo cosas muy diversas, desde microondas hasta plaquetas de autos?",
        answer:
          "Sí. El sistema no te obliga a trabajar con categorías predefinidas. Creás los tipos de dispositivo que vos reparás ('microondas', 'ECU automotriz', 'balanza electrónica') con los campos que te sirven, y gestionás todo desde el mismo panel. No hay formato rígido que se imponga a tu realidad.",
      },
      {
        question: "¿Cómo organizo un inventario con componentes muy variados?",
        answer:
          "Usás categorías libres que vos definís, por ejemplo por tipo de componente (capacitores electrolíticos, resistencias SMD, relés, integrados). Cada producto guarda además el tipo de equipo (audio, TV, electrodomésticos) y el proveedor. Lo encontrás por nombre, por código o con esos filtros.",
      },
      {
        question: "¿Puedo manejar reparaciones con piezas que pido al exterior?",
        answer:
          "Sí. Pasás la orden a 'esperando repuesto' y le ponés una fecha estimada. El cliente ve las dos cosas en su link de seguimiento y recibe un aviso cuando la pieza llega y retomás la reparación. Evitás las llamadas semanales preguntando 'cómo va'.",
      },
      {
        question: "¿Sirve para hacer presupuestos antes de abrir el equipo?",
        answer:
          "Sí. Podés cobrar un 'cargo por diagnóstico' como orden aparte, dar un presupuesto estimativo y, cuando el cliente aprueba, pasás al trabajo completo. Todo queda trazado: diagnóstico, presupuesto, aprobación y reparación en el mismo historial.",
      },
      {
        question: "¿Cómo cobro si el cliente suma tareas después de abrir la orden?",
        answer:
          "Abrís la orden con el trabajo original y si el cliente suma tareas (cambio de un capacitor adicional, limpieza interna, re-soldadura de pines) agregás los repuestos y servicios a la misma orden y el total se actualiza. Si querés que los apruebe antes, le mandás un presupuesto con los extras y lo firma desde el celular.",
      },
    ],
    relatedSlugs: ["consolas", "computadoras"],
    keywords: [
      "software reparación electrónicos",
      "sistema taller electrónica",
      "gestión reparaciones electrónicos",
      "software taller reparaciones",
      "sistema servicio técnico electrónica",
      "órdenes trabajo electrónicos",
    ],
  },
  {
    slug: "tablets",
    title: "Reparación de Tablets",
    metaTitle: "Software para Taller de Reparación de Tablets | STApp",
    metaDescription:
      "Sistema de gestión para talleres de reparación de tablets y iPads. Órdenes de trabajo, seguimiento de reparaciones, inventario de pantallas y repuestos.",
    icon: Tablet,
    heroTitle: "El software ideal para tu taller de",
    heroHighlight: "reparación de tablets",
    heroDescription:
      "Gestioná reparaciones de iPads, tablets Samsung, Lenovo y más. Registrá diagnósticos, controlá stock de pantallas y digitalizadores, y mantené informado a tu cliente.",
    cardDescription:
      "Stock por modelo, presupuestos según el tipo de pantalla y seguimiento por WhatsApp para iPads y tablets Android.",
    longIntro: [
      "Las tablets parecen celulares grandes pero en la mesa del técnico son otra cosa. Los iPad requieren herramientas específicas y pegamento caliente, las Samsung Galaxy Tab usan displays únicos por modelo, y una Lenovo no cruza repuestos con una Huawei. Los clientes (padres con tablets de los chicos, comercios con terminales Android para pedidos, empresas con iPads para ventas en la calle) llegan con equipos distintos y el taller que no ordena su stock por modelo termina perdiendo plata en repuestos mal comprados.",
      "STApp ordena ese caos. Organizás el stock por marca y modelo exacto (iPad Pro 11\" 3ra gen, Samsung Tab A7 Lite, Lenovo Tab M10 Plus), generás presupuestos diferenciados según si es cambio de digitalizador, pantalla completa o solo vidrio, y el cliente sigue su reparación por WhatsApp sin tener que llamarte. Todo diseñado para que un taller con volumen de tablets pueda escalar sin volverse un desastre operativo.",
    ],
    problems: [
      "Las tablets tienen repuestos específicos y es difícil mantener stock organizado",
      "Los clientes no saben el estado de su tablet y llaman constantemente",
      "Necesitás diferenciar reparaciones de pantalla, batería y software",
      "Los presupuestos varían mucho según el modelo y no tenés un sistema ágil",
    ],
    solutions: [
      {
        title: "Inventario por modelo",
        description:
          "Organizá pantallas, digitalizadores, baterías y flex por marca y modelo de tablet. Alertas de stock bajo para no perder ventas.",
      },
      {
        title: "Seguimiento en tiempo real",
        description:
          "Tu cliente accede a un link único para ver el estado de su tablet: recibida, en diagnóstico, esperando repuesto, reparada, lista.",
      },
      {
        title: "Presupuestos rápidos",
        description:
          "Generá presupuestos profesionales en segundos seleccionando el tipo de reparación y el modelo de tablet.",
      },
      {
        title: "Historial completo",
        description:
          "Cada tablet queda registrada con su historial de reparaciones, fotos del antes y después, y datos de garantía.",
      },
    ],
    workflow: [
      {
        title: "Identificación del modelo",
        description:
          "Cargás marca, modelo y número de serie. Al sumar un servicio con precios por modelo, el sistema elige solo el de esa tablet, y los repuestos los buscás en tu stock sin salir de la orden.",
      },
      {
        title: "Diagnóstico específico",
        description:
          "Elegís qué falla de una lista que podés ajustar (pantalla rota, táctil, batería, no carga, WiFi). Con plantillas de presupuesto para los trabajos que más repetís, ganás velocidad al presupuestar.",
      },
      {
        title: "Presupuesto y aprobación",
        description:
          "Enviás el presupuesto por WhatsApp; el cliente ve cada ítem con su precio y lo aprueba con firma digital. La fecha estimada de entrega la ve en su link de seguimiento.",
      },
      {
        title: "Reparación registrada",
        description:
          "Fotos antes, durante y después de la reparación, una bitácora con lo que se hizo, los repuestos usados y las horas trabajadas. Protege al taller de reclamos y sirve para ajustar márgenes.",
      },
      {
        title: "Retiro con prueba",
        description:
          "El cliente prueba el táctil y la respuesta frente al técnico, firma la entrega conforme y recibe su garantía, con los días y el alcance acordados. Reclamos posteriores tienen menos margen de discusión.",
      },
    ],
    specificFeatures: [
      {
        title: "Stock diferenciado por tipo de pantalla",
        description:
          "Separás vidrio solo, vidrio + táctil y pantalla completa (LCD + táctil unificado). Cada una tiene su precio y disponibilidad distinta, y el presupuesto se arma con la opción correcta.",
      },
      {
        title: "Tiempo promedio de reparación",
        description:
          "Un reporte te muestra cuántos días tarda en promedio cada tipo de equipo, desde que entra hasta que queda reparado, según tus propias órdenes. Con ese dato prometés plazos que podés cumplir.",
      },
      {
        title: "Control de adhesivos e insumos",
        description:
          "Cargás el pegamento B-7000, la cinta OCA y los kits de apertura como productos del inventario y los sumás a la orden que los usa. Así entran al costo real de la reparación y evitás vender por debajo del costo.",
      },
      {
        title: "Seguimiento web con link único",
        description:
          "El cliente abre un link sin descargar nada, ve el estado de su iPad, el ETA actualizado, las fotos del equipo y el presupuesto. Cero fricción: nadie tiene que instalar una app para ser cliente.",
      },
    ],
    faqs: [
      {
        question: "¿Puedo manejar reparaciones de tablets con displays difíciles de conseguir?",
        answer:
          "Sí. Pasás la orden a 'esperando repuesto', con una fecha estimada. El cliente ve las dos cosas en su link de seguimiento y recibe un aviso cuando la pieza llega y retomás la reparación. Si cambia el plazo, actualizás la fecha en la orden y el link ya muestra la nueva, sin que tengas que escribirle.",
      },
      {
        question: "¿Cómo diferencio presupuestos entre cambio de vidrio y de pantalla completa?",
        answer:
          "En el catálogo cargás ambas opciones por modelo (vidrio solo vs. pantalla completa con LCD), cada una con su costo y tarifa de mano de obra. Al armar el presupuesto seleccionás cuál aplica, y si el diagnóstico cambia (el LCD también estaba dañado) corregís el presupuesto y se lo volvés a mandar al cliente para que lo apruebe.",
      },
      {
        question: "¿Sirve para iPads con software (activación, iCloud, restore)?",
        answer:
          "Sí. Cargás esos trabajos en tu lista de servicios (restauración, actualización, activación), cada uno con su precio y su duración estimada, y los sumás a la orden del iPad. Funciona igual que una reparación física, con presupuesto, aprobación, seguimiento y avisos en cada cambio de estado.",
      },
      {
        question: "¿Puedo llevar historial por tablet con el número de serie?",
        answer:
          "Sí. Cargás el número de serie o el IMEI en la orden. Si un cliente vuelve con la misma tablet seis meses después, buscás ese número y tenés el historial completo: qué se reparó, qué repuesto se usó, qué garantía tiene vigente. Especialmente útil para reclamos por garantía.",
      },
      {
        question: "¿Cómo manejo clientes con varias tablets (colegios, oficinas)?",
        answer:
          "Creás el cliente como 'empresa' e ingresás varias tablets juntas en una sola recepción, con firma digital del responsable. Cuando están listas entregás el lote y cobrás todo junto. En la ficha del cliente queda el historial de reparaciones, que te deja ver cuál se rompe más y sugerir reemplazos.",
      },
    ],
    relatedSlugs: ["celulares", "electronicos"],
    keywords: [
      "software reparación tablets",
      "sistema taller tablets",
      "gestión reparaciones iPad",
      "software taller tablets",
      "órdenes trabajo tablets",
      "inventario repuestos tablets",
    ],
  },
  {
    slug: "consolas",
    title: "Reparación de Consolas",
    metaTitle: "Software para Taller de Reparación de Consolas | STApp",
    metaDescription:
      "Sistema de gestión para talleres de reparación de consolas de videojuegos. PlayStation, Xbox, Nintendo Switch. Órdenes de trabajo, inventario y seguimiento.",
    icon: Gamepad2,
    heroTitle: "Gestioná tu taller de reparación de",
    heroHighlight: "consolas de videojuegos",
    heroDescription:
      "PlayStation, Xbox, Nintendo Switch: administrá reparaciones de consolas con un sistema profesional. Control de órdenes, repuestos y comunicación con clientes.",
    cardDescription:
      "Órdenes, stock por plataforma y garantía con fotos para PlayStation, Xbox y Nintendo Switch.",
    longIntro: [
      "Las reparaciones de consolas tienen picos estacionales (post-Navidad, vacaciones, lanzamientos grandes), clientes jóvenes muy exigentes con el tiempo y fallas técnicas específicas que no se parecen a otras reparaciones: drift de joysticks, lectores ópticos que no leen discos, ventiladores ruidosos, cambio de pasta térmica en PS4 y PS5, HDMI quemado por conexión indebida, Switch con problemas de carga o joycons desincronizados.",
      "STApp gestiona tu taller de consolas pensando en esto. Categorizás por plataforma (PlayStation, Xbox, Nintendo), llevás stock específico (joycons, lectoras, ventiladores, pasta térmica de calidad), y el cliente gamer sigue cada paso por WhatsApp. Además, documentás garantía digital con fotos del antes/después. En este rubro los reclamos por 'me lo devolvieron peor' son frecuentes, y la evidencia visual te protege.",
    ],
    problems: [
      "Las consolas requieren diagnósticos técnicos específicos difíciles de documentar",
      "Los repuestos de consolas son variados y de alta rotación en temporadas",
      "Los clientes gamers son exigentes y quieren saber el estado exacto",
      "Las garantías de reparación de consolas son críticas y se pierden sin sistema",
    ],
    solutions: [
      {
        title: "Diagnóstico detallado",
        description:
          "Campos personalizados para cada tipo de consola: problemas de HDMI, ventiladores, lectoras, joysticks, placas. Todo documentado.",
      },
      {
        title: "Stock por consola",
        description:
          "Organizá repuestos por tipo de consola: PS5, Xbox Series, Switch. Controlá el stock de componentes específicos con alertas automáticas.",
      },
      {
        title: "Notificaciones instantáneas",
        description:
          "Avisá a tu cliente por WhatsApp cuando su consola esté lista. Sin llamadas, sin demoras.",
      },
      {
        title: "Garantía documentada",
        description:
          "Cada reparación queda con garantía registrada digitalmente. El cliente accede a su comprobante desde cualquier dispositivo.",
      },
    ],
    workflow: [
      {
        title: "Recepción con serial",
        description:
          "Cargás la consola por número de serie y modelo (PS5 Digital, Xbox Series S, Switch OLED, PS4 Slim). El sistema te ofrece una lista de fallas comunes en consolas, que podés ajustar, para anotar el problema en un toque.",
      },
      {
        title: "Diagnóstico visual y técnico",
        description:
          "Abrís la consola, fotografiás componentes, detectás la falla (lector KEM-497, ventilador trabado, joystick con drift, placa con corto). Cargás el resultado con evidencia visual del estado interno.",
      },
      {
        title: "Presupuesto detallado",
        description:
          "Algunas fallas llevan varios trabajos (limpieza profunda, pasta térmica, cambio de ventilador). Los cargás por separado, cada uno con su precio, y el cliente ve qué paga antes de aprobar.",
      },
      {
        title: "Reparación con registro fotográfico",
        description:
          "Foto antes, durante (con los componentes cambiados) y después de la reparación. Esto te protege frente a reclamos 'me lo devolvieron rayado' o 'faltaba un tornillo', que son habituales en el rubro.",
      },
      {
        title: "Test extendido y entrega",
        description:
          "Probás la consola con un juego real durante 15-30 minutos para detectar sobrecalentamiento o drift residual antes de avisarle al cliente que está lista. Anotás el resultado en la bitácora de la orden y recién ahí la pasás a 'reparado'.",
      },
    ],
    specificFeatures: [
      {
        title: "Stock por plataforma",
        description:
          "Separás joycons Switch, joysticks PS4/PS5, drives ópticos Xbox, ventiladores, pasta térmica premium, con stock visible por plataforma para planificar picos de demanda estacionales.",
      },
      {
        title: "Las fallas más frecuentes de tu taller",
        description:
          "Armás tu propia lista de fallas (drift, HDMI, lectora, sobrecalentamiento) y la usás al recibir cada consola. Después, un reporte te muestra cuáles se repiten más, para saber qué repuestos tener a mano.",
      },
      {
        title: "Evidencia fotográfica por etapa",
        description:
          "Guardás cada foto según el momento: ingreso, diagnóstico, componente, reparación o entrega. Crítico en consolas donde los reclamos post-reparación son habituales y la foto resuelve la discusión.",
      },
      {
        title: "Garantía a la medida de cada orden",
        description:
          "Al entregar elegís el plazo: 30 días por una limpieza, 90 por un joycon nuevo, 180 por un cambio de placa. También definís qué cubre, y el comprobante de entrega sale con esos datos.",
      },
    ],
    faqs: [
      {
        question: "¿Gestiono tanto reparaciones físicas como temas de software (backup de saves, recupero de cuenta)?",
        answer:
          "Sí. Cargás esos trabajos en tu lista de servicios (backup de juegos, recupero de partidas guardadas, actualización de firmware), cada uno con su precio y su duración estimada. Los sumás a la orden solos o junto con una reparación física, con la consola identificada por número de serie.",
      },
      {
        question: "¿Cómo manejo las temporadas altas cuando entran muchas consolas juntas?",
        answer:
          "Filtrás las órdenes por estado y por técnico para ver qué consolas están sin diagnóstico, cuáles esperan repuesto y cuáles ya se pasaron de fecha. Asignás técnicos por tipo de trabajo (uno a lectoras, otro a joysticks, otro a placas) y cada cliente ve el estado y la fecha estimada en su link de seguimiento.",
      },
      {
        question: "¿Sirve para llevar control de repuestos específicos como lectoras o ventiladores?",
        answer:
          "Sí. Cargás cada repuesto con su código de parte (ej: 'lectora KEM-497AAA para PS4 Slim'), le ponés categoría, proveedor y stock mínimo, y el sistema te alerta cuando el stock baja. Especialmente útil en drives y joysticks que tienen alta rotación.",
      },
      {
        question: "¿Cómo documento reparaciones para evitar discusiones cuando el cliente retira?",
        answer:
          "Fotos al ingresar (estado externo, rayones previos), fotos durante la reparación (componentes cambiados), foto del test final. Todo linkeado a la orden, y el cliente firma al retirar que recibió conforme. Frente a un reclamo, tenés la evidencia cronológica.",
      },
      {
        question: "¿Manejo garantías distintas por tipo de reparación?",
        answer:
          "Sí. Configurás un plazo por defecto para el taller y en cada entrega lo cambiás según el trabajo: por ejemplo 30 días para una limpieza, 90 para un cambio de componentes, 180 para placas o soldaduras mayores. El comprobante de entrega sale con la fecha y el alcance que elegiste.",
      },
    ],
    relatedSlugs: ["celulares", "electronicos"],
    keywords: [
      "software reparación consolas",
      "sistema taller consolas",
      "gestión reparaciones PlayStation",
      "software taller consolas videojuegos",
      "reparación Xbox Nintendo Switch",
      "órdenes trabajo consolas",
    ],
  },
]

export function getUseCase(slug: string): UseCase | undefined {
  return useCases.find((uc) => uc.slug === slug)
}
