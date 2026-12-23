/** Spanish rules (row D10a). Matched on the folded form: `diseñador` is `disenador`. */
import { amb, exc, inc, productPhraseRows, NOT_UI_AFTER, UXUI, WORD } from './build.ts';
import type { RuleRow } from '../types.ts';

const DOR = 'disenad(?:or|ora|ores|oras)';

export const ES_RULES: readonly RuleRow[] = [
  ...productPhraseRows('es', 'product', 'disenador-de-producto', `${DOR} (?:de )?productos?|diseno (?:de )?productos?`, ['Diseñador de producto', 'Diseño de producto', 'Diseñadora de Producto Senior'], ['Diseñador de producto digital', 'Diseñadora de Producto Digital', 'Diseñador de producto, App móvil', 'UX/UI Diseñador de producto']),
  inc('es', 'uxui', 'disenador-ux', `${DOR} (?:de )?${UXUI}|${DOR} (?:de )?(?:interfaces?|experiencia(?: de usuarios?)?)|diseno (?:de )?(?:ux|ui|interfaces?|experiencia(?: de usuarios?)?)`, ['Diseñador UX/UI', 'Diseñadora de interfaces', 'Diseño de experiencia de usuario', 'Diseñador UX']),
  inc('es', 'interaction', 'disenador-de-interaccion', `${DOR} (?:de )?interaccion|diseno (?:de )?interaccion`, ['Diseñador de interacción', 'Diseño de interacción']),
  inc('es', 'research', 'investigador-ux', 'investigad(?:or|ora|ores|oras) (?:de )?(?:ux|usuarios?|experiencia(?: de usuarios?)?)|investigacion (?:de )?(?:ux|usuarios?)', ['Investigador UX', 'Investigadora de usuarios', 'Investigación de usuarios']),
  inc('es', 'content', 'redactor-ux', `redact(?:or|ora|ores|oras) ux|${DOR} (?:de )?contenidos?|diseno (?:de )?contenidos?|escritura ux`, ['Redactor UX', 'Diseñadora de contenidos', 'Diseño de contenido']),
  inc('es', 'systems', 'sistemas-de-diseno', 'sistemas? de diseno', ['Especialista en sistemas de diseño', 'Sistema de diseño'], { no: ['Sistemática de diseño'] }),
  inc('es', 'service', 'disenador-de-servicios', `${DOR} (?:de )?servicios?|diseno (?:de )?servicios?`, ['Diseñador de servicios', 'Diseño de servicio']),
  inc('es', 'ops', 'operaciones-de-diseno', 'operaciones de diseno', ['Responsable de operaciones de diseño'], { no: ['Operaciones de diseñadora'] }),

  amb('es', 'disenador', DOR, ['Diseñador', 'Diseñadora Senior']),
  amb('es', 'diseno', 'diseno', ['Responsable de diseño', 'Jefe de Diseño'], { no: ['Diseñando cosas'] }),
  amb('es', 'creativo', 'creativ[oa]s?', ['Creativo', 'Directora Creativa']),
  amb('es', 'investigador', 'investigad(?:or|ora|ores|oras)', ['Investigador', 'Investigadora senior']),

  exc('es', 'engineering', 'ingeniero', 'ingenier(?:o|a|os|as|ia)|desarroll(?:ador|adora|adores|adoras)|programad(?:or|ora|ores|oras)', ['Ingeniero de software', 'Desarrolladora Backend', 'Programador Java'], { no: ['Ingeniosa Diseñadora'] }),
  exc('es', 'sales', 'ventas', 'ventas|comercial|comerciales|vendedor(?:a|es|as)?', ['Ejecutivo de ventas', 'Director Comercial', 'Vendedora'], { no: ['Comercialización'] }),
  exc('es', 'marketing', 'marketing', 'mercadotecnia|comunicacion|redes sociales', ['Responsable de mercadotecnia', 'Comunicación Interna', 'Gestor de redes sociales'], { no: ['Marketplace'] }),
  exc('es', 'recruiting', 'reclutador', 'reclutad(?:or|ora|ores|oras)|reclutamiento|seleccion de personal', ['Reclutadora IT', 'Técnico de selección de personal'], { no: ['Reclutado'] }),
  exc('es', 'graphic', 'grafico', 'grafic[oa]s?', ['Diseñador gráfico', 'Diseño Gráfico'], { no: ['Gráficamente'] }),
  exc('es', 'brand', 'marca', 'marcas?|branding', ['Responsable de marca', 'Diseñador de Branding'], { no: ['Marcador'] }),
  exc('es', 'motion-art', 'animacion', `animacion|animad(?:or|ora|ores|oras)|audiovisual|ilustrad(?:or|ora|ores|oras)|ilustracion|fotograf${WORD}`, ['Diseñador de animación', 'Productor audiovisual', 'Ilustradora', 'Fotógrafo'], { no: ['Ilustre Diseñador'] }),
  exc('es', 'physical', 'industrial', `industrial|interiores|moda|textil|joyeria|mobiliario|mecanic[oa]s?|electric[oa]s?|electronic[oa]s?|arquitect${WORD}|automocion`, ['Diseñador industrial', 'Diseñadora de moda', 'Diseñador de interiores', 'Arquitecto'], { no: ['Modales'] }),
  exc('es', 'game', 'videojuegos', 'videojuegos?|juegos?', ['Diseñador de videojuegos', 'Diseñador de juegos'], { no: ['Juguete'] }),
  exc('es', 'admin', 'contable', `contab${WORD}|finanzas|financier[oa]s?|abogad[oa]s?|juridic[oa]|administrativ[oa]s?|recursos humanos|nominas?`, ['Contable', 'Analista financiero', 'Abogada', 'Administrativo de recursos humanos'], { no: ['Administrador de sistemas'] }),
  exc('es', 'science', 'datos', 'analista de datos|ingeniero de datos|cientifico de datos|aprendizaje automatico', ['Analista de datos', 'Científico de datos'], { no: ['Diseñador de datos'] }),

  // ---- exclude: a design phrase names the subject or the audience of ANOTHER job, or the title says the product is physical (D10a-1, D10a-2) ----
  exc('es', 'engineering', 'software', 'software|informatic[oa]s?|analista programador', ["Técnico informático", "Analista programador", "Diseñador de producto software"], { no: ["Softwarera"] }),
  exc('es', 'quality', 'calidad', 'control de calidad|aseguramiento de (?:la )?calidad|probad(?:or|ora|ores|oras)|pruebas automatizadas|(?<!usability )tester', ["Técnico de control de calidad UX/UI", "Probador de software", "Tester UX"], { no: ["Calidades Lead"] }),
  exc('es', 'analytics', 'inteligencia-de-negocio', 'analista de negocios?|analista bi', ["Analista BI", "Analista de negocio, Design Systems"], { no: ["Analistas Lead"] }),
  exc('es', 'people', 'talento', 'talento|personas y cultura|gestion de personas|operaciones de personas', ["Responsable de talento, Diseño de producto", "Operaciones de personas"], { no: ["Talentoso Lead"] }),
  exc('es', 'assistant', 'asistente', 'asistentes?|secretari[oa]s?|coordinador(?:a|es|as)? de equipos?', ["Asistente del Diseñador de producto", "Coordinadora de equipo, Diseño de producto"], { no: ["Asistencia Lead"] }),
  exc('es', 'customer', 'atencion-al-cliente', 'atencion al cliente|servicio al cliente|exito del cliente|gestor(?:a|es|as)? de cuentas', ["Responsable de atención al cliente, UX", "Gestor de cuentas, Diseño de servicios"], { no: ["Clientela Lead"] }),
  exc('es', 'education', 'formacion', 'instructor(?:a|es|as)?|profesor(?:a|es|as)?|formador(?:a|es|as)?|docentes?|talleres?|cursos?|bootcamps?|mentor(?:a|es|as)?|facilitador(?:a|es|as)?', ["Instructor de UX/UI", "Profesora de diseño de producto", "Docente de UX", "Facilitador de talleres de diseño"], { no: ["Recursos Lead"] }),
  exc('es', 'study', 'participante', 'participantes?|medic[oa]s?|clinic[oa]s?', ["Participante en investigación UX", "Médico, Investigación de usuarios"], { no: ["Participación Lead"] }),
  exc('es', 'records', 'gestion-documental', 'gestion documental|gestion de registros', ["Arquitecto de información, Gestión documental"], { no: ["Gestionar Lead"] }),
  exc('es', 'physical-evidence', 'evidencia-fisica', `fisic[oa]s?|electrodomesticos?|hidraulic[oa]s?|neumatic[oa]s?|cocinas?|cnc|mecanizad(?:o|a|os|as)|soldadura|utillajes?|valvulas?|iluminacion|luminarias?|ensamblajes?|(?<!(?:ui|ux|interfaz|diseno|sistemas?) )(?<!(?:ui|ux|interfaz|diseno|sistemas?) de )componentes?${NOT_UI_AFTER}|chapa|plasticos?|inyeccion|bicicletas?|bicis?|muebles?|maquinas?|maquinaria|gruas?|moldes?`, ["Diseñador de producto - Mecanizado CNC", "Diseñador de producto físico", "Diseñador de producto, Electrodomésticos", "Diseñador de producto - Componentes", "Diseñador de producto - Válvulas", "Diseñador de producto - Bicicletas", "Diseñador de producto - Muebles", "Diseñador de producto - Máquinas", "Diseñador de producto - Grúas", "Diseñador de producto - Moldes de inyección"], { no: ["Diseñador de producto, Componentes de interfaz", "Físicamente Lead"] }),
];
