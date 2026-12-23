/** Portuguese rules (row D10a), Brazilian and European forms. Matched on the folded form (`experiência` is `experiencia`). */
import { amb, exc, inc, productPhraseRows, NOT_UI_AFTER, UXUI, WORD } from './build.ts';
import type { RuleRow } from '../types.ts';

const DSG = '(?:designers?|design)';

export const PT_RULES: readonly RuleRow[] = [
  ...productPhraseRows('pt', 'product', 'designer-de-produto', `${DSG} (?:de |do )?produtos?`, ['Designer de Produto', 'Design de produto', 'Designer de Produtos Sênior'], ['Design de produto digital', 'Designer de Produto Digital', 'Designer de produto UX', 'Designer de produto - App']),
  inc('pt', 'uxui', 'designer-ux', `${DSG} (?:de )?${UXUI}|${DSG} (?:de |da )?(?:interfaces?|experiencia(?: do (?:usuario|utilizador))?)`, ['Designer UX/UI', 'Designer de interfaces', 'Designer de experiência do usuário']),
  inc('pt', 'interaction', 'designer-de-interacao', `${DSG} (?:de )?interacao`, ['Designer de interação', 'Design de interação']),
  inc('pt', 'research', 'pesquisador-ux', '(?:pesquisad(?:or|ora|ores|oras)|investigad(?:or|ora|ores|oras)) (?:de |em )?(?:ux|usuarios?|utilizadores?)|pesquisa (?:com |de )?usuarios?', ['Pesquisador UX', 'Investigadora de utilizadores', 'Pesquisa com usuários']),
  inc('pt', 'content', 'redator-ux', `${DSG} (?:de )?conteudos?|redat(?:or|ora|ores|oras) ux`, ['Designer de conteúdo', 'Redatora UX']),
  inc('pt', 'systems', 'sistemas-de-design', 'sistemas? de design', ['Especialista em sistemas de design', 'Sistema de design'], { no: ['Sistemática de design'] }),
  inc('pt', 'service', 'designer-de-servicos', `${DSG} (?:de )?servicos?`, ['Designer de serviços', 'Design de serviço']),

  amb('pt', 'criativo', 'criativ[oa]s?', ['Criativo', 'Diretora Criativa']),
  amb('pt', 'pesquisador', 'pesquisad(?:or|ora|ores|oras)|investigad(?:or|ora|ores|oras)', ['Pesquisador', 'Investigadora']),

  exc('pt', 'engineering', 'engenheiro', 'engenheir[oa]s?|engenharia|desenvolvedor(?:a|es|as)?|programad(?:or|ora|ores|oras)', ['Engenheiro de software', 'Desenvolvedora Backend', 'Programador'], { no: ['Engenhosa Designer'] }),
  exc('pt', 'sales', 'vendas', 'vendas|vendedor(?:a|es|as)?|comercial|comerciais', ['Executivo de vendas', 'Gerente Comercial', 'Vendedora'], { no: ['Comercializar'] }),
  exc('pt', 'marketing', 'marketing', 'comunicacao|redes sociais', ['Analista de comunicação', 'Comunicação Interna'], { no: ['Marketplace'] }),
  exc('pt', 'recruiting', 'recrutador', 'recrutad(?:or|ora|ores|oras)|recrutamento', ['Recrutadora', 'Analista de recrutamento'], { no: ['Recrutado'] }),
  exc('pt', 'graphic', 'grafico', 'grafic[oa]s?', ['Designer gráfico', 'Design Gráfico'], { no: ['Graficamente'] }),
  exc('pt', 'brand', 'marca', 'marcas?', ['Gerente de marca', 'Diretora de marcas'], { no: ['Marcador'] }),
  exc('pt', 'motion-art', 'animacao', `animacao|animad(?:or|ora|ores|oras)|ilustrad(?:or|ora|ores|oras)|ilustracao|fotograf${WORD}`, ['Animador 3D', 'Fotógrafo', 'Ilustradora'], { no: ['Ilustre'] }),
  exc('pt', 'physical', 'industrial', `industrial|interiores|moda|textil|joias|mobiliario|mecanic[oa]s?|eletric[oa]s?|eletronic[oa]s?|arquitet${WORD}`, ['Designer industrial', 'Designer de interiores', 'Designer de moda', 'Arquiteto'], { no: ['Modal'] }),
  exc('pt', 'admin', 'contabil', `contab${WORD}|financ${WORD}|juridic[oa]|advogad[oa]s?|administrativ[oa]s?|recursos humanos|rh`, ['Contabilista', 'Analista financeiro', 'Advogada', 'Assistente administrativo'], { no: ['Rhino Designer'] }),

  // ---- exclude: a design phrase names the subject or the audience of ANOTHER job, or the title says the product is physical (D10a-1, D10a-2) ----
  exc('pt', 'engineering', 'software', 'software|informatic[oa]s?', ["Designer de Produto, Software", "Técnico informático"], { no: ["Softwares Lead"] }),
  exc('pt', 'quality', 'qualidade', 'qualidade|testador(?:a|es|as)?|testes automatizados|qa', ["Analista de qualidade UX/UI", "Testador de software"], { no: ["Qualidades Lead"] }),
  exc('pt', 'analytics', 'business-intelligence', 'analista de (?:dados|negocios?)|analista bi', ["Analista de negócios", "Analista de dados, Design System"], { no: ["Analistas Lead"] }),
  exc('pt', 'people', 'talentos', 'talentos?|pessoas e cultura|gente e cultura|people operations|gestao de pessoas', ["Recrutador de talentos Design de Produto", "Gestão de pessoas"], { no: ["Talentoso Lead"] }),
  exc('pt', 'assistant', 'assistente', 'assistentes?|secretari[oa]s?|coordenador(?:a|es|as)? de equipes?|coordenador(?:a|es|as)? de equipa', ["Assistente do Designer de Produto", "Coordenadora de equipe, Design de produto"], { no: ["Assistência Lead"] }),
  exc('pt', 'customer', 'atendimento-ao-cliente', 'atendimento ao cliente|servico ao cliente|sucesso do cliente|gerente de contas?|gestor(?:a|es|as)? de contas?', ["Analista de atendimento ao cliente, UX", "Gestor de contas, Design de serviços"], { no: ["Clientela Lead"] }),
  exc('pt', 'education', 'instrutor', 'instrutor(?:a|es|as)?|professor(?:a|es|as)?|formador(?:a|es|as)?|docentes?|oficinas?|cursos?|bootcamps?|mentor(?:a|es|as)?|facilitador(?:a|es|as)?|treinador(?:a|es|as)?', ["Instrutor de UX/UI", "Professora de design de produto", "Facilitador de oficinas de design", "Mentor UX"], { no: ["Recursos Lead"] }),
  exc('pt', 'study', 'participante', 'participantes?|medic[oa]s?|doutor(?:a|es|as)?|clinic[oa]s?', ["Participante de pesquisa UX", "Médico, Pesquisa com usuários"], { no: ["Participação Lead"] }),
  exc('pt', 'records', 'gestao-documental', 'gestao documental|gestao de registos|gestao de registros', ["Arquiteto de informação, Gestão documental"], { no: ["Gestão Lead"] }),
  exc('pt', 'physical-evidence', 'evidencia-fisica', `fisic[oa]s?|eletrodomestic[oa]s?|hidraulic[oa]s?|pneumatic[oa]s?|cozinhas?|cnc|usinagem|soldagem|soldadura|ferramental|valvulas?|iluminacao|luminarias?|(?<!(?:ui|ux|design|sistemas?|interface) )(?<!(?:ui|ux|design|sistemas?|interface) de )componentes?${NOT_UI_AFTER}|chapa|plasticos?|injecao|bicicletas?|bikes?|moveis|maquinas?|maquinaria|gruas?|guindastes?|moldes?`, ["Designer de Produto - Componentes Pneumáticos", "Designer de Produto físico", "Designer de Produto, Eletrodomésticos", "Designer de Produto - Iluminação", "Designer de Produto – Bicicletas", "Designer de Produto - Móveis", "Designer de Produto - Máquinas", "Designer de Produto - Guindastes"], { no: ["Designer de Produto, Componentes de interface", "Fisicamente Lead"] }),
];
