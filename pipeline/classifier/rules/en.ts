/** English rules (row D10a). The taxonomy aliases come from `aliases.ts`; this file extends them. */
import { amb, exc, inc, NOT_UI_AFTER, WORD } from './build.ts';
import type { RuleRow } from '../types.ts';

export const EN_RULES: readonly RuleRow[] = [
  // ---- include: roles, beyond the taxonomy aliases ----
  inc('en', 'uxui', 'ux-design', 'ux ?design(?:er|ers)?', ['UX Design Lead', 'UXDesigner'], { no: ['Luxdesign Studio'] }),
  inc('en', 'uxui', 'ux-and-ui', '(?:ux(?: and |[ ]?[&+][ ]?)ui|ui(?: and |[ ]?[&+][ ]?)ux)', ['UX & UI Designer', 'UI and UX Designer', 'UX+UI Designer'], { no: ['UX or UI', 'UI and UI Specialist', 'UX & UX Lead'] }),
  inc('en', 'uxui', 'user-experience-design', 'user (?:experience|interface) design(?:er|ers)?', ['User Experience Designer', 'User Interface Design Lead']),
  inc('en', 'uxui', 'ux-architect', 'ux architects?', ['UX Architect', 'Senior UX Architects'], { loose: true }),
  // D10a-1: a bare `information architect` is also a records or data job: an include only next to `ux`, `user experience` or `design`.
  inc('en', 'uxui', 'information-architect-ux', '(?:(?:ux|user experience|design) information architects?|information architects?[ ,/|(]+(?:ux|user experience|design)\\)?(?= \\||$))', ['UX Information Architect', 'Information Architect, UX', 'Information Architect - User Experience', 'Information Architect (Design)'], { loose: true, no: ['Information Architect', 'Information Architect, Records'] }),
  inc('en', 'interaction', 'ixd', 'ixd', ['IxD Designer'], { loose: true }),
  inc('en', 'research', 'ux-researchers', 'ux research(?:er|ers)?', ['UX Researchers', 'Senior UX Research Lead']),
  inc('en', 'research', 'researcher-ux', 'researchers?[ ,/|]+(?:ux|user experience)(?= \\||$)', ['Staff Researcher, UX', 'Researcher - UX'], { loose: true, no: ['Researcher, UX Platform'] }),
  inc('en', 'product', 'designer-comma-product', 'designers?[ ,/|(]+(?:digital )?product\\)?(?= \\||$)', ['Designer, Product', 'Senior Designer - Product (Remote)', 'Designer (Product)'], { loose: true, no: ['Designer, Product Launches'] }),
  inc('en', 'uxui', 'designer-comma-ux', 'designers?[ ,/|(]+(?:ux|ui|ux/ui)\\)?(?= \\||$)', ['Designer, UX', 'Lead Designer, UI', 'Designer (UX)'], { loose: true, no: ['Designer, UX Platform'] }),
  inc('en', 'research', 'user-researcher', 'user research(?:er|ers)?', ['User Researcher', 'Staff User Research Lead']),
  inc('en', 'research', 'design-researcher', 'design research(?:er|ers)?', ['Design Researcher'], { no: ['Redesign Research'] }),
  inc('en', 'research', 'user-experience-researcher', 'user experience research(?:er|ers)?', ['User Experience Researcher']),
  inc('en', 'research', 'usability', 'usability (?:research(?:er)?|test(?:er|ing)|analyst|specialist)', ['Usability Researcher', 'Usability Tester'], { loose: true }),
  inc('en', 'content', 'content-designers', 'content design(?:er|ers)?', ['Content Designers', 'Principal Content Design Lead']),
  inc('en', 'content', 'ux-writers', 'ux writers?', ['UX Writers', 'Senior UX Writer']),
  inc('en', 'content', 'ux-content', 'ux content (?:design(?:er)?|strategist|writer)', ['UX Content Strategist']),
  inc('en', 'systems', 'designsystems', 'designsystems?', ['Designsystem Lead', 'Designsystems Manager'], { no: ['Design Systems'] }),
  inc('en', 'service', 'service-designers', 'service design(?:er|ers)?', ['Service Designers', 'Service Design Lead']),
  inc('en', 'ops', 'design-operations', 'design operations?', ['Design Operations Manager']),
  inc('en', 'ops', 'design-ops', 'design ?ops', ['DesignOps Lead', 'Design Ops Manager'], { no: ['Hops Design'] }),

  // ---- ambiguous: could be a design job, the rules cannot name the role ----
  amb('en', 'designer', 'designers?', ['Designer', 'Senior Designers']),
  amb('en', 'design', 'design', ['Design Lead', 'Head of Design']),
  amb('en', 'information-architect', 'information architects?', ['Information Architect', 'Senior Information Architects'], { note: 'bare information architect: also a records, data or content-model job' }),
  amb('en', 'ux', 'ux', ['UX Lead', 'Senior UX Specialist'], { no: ['Luxembourg Office Manager'] }),
  amb('en', 'ui', 'ui', ['UI Specialist']),
  amb('en', 'user-experience', 'user (?:experience|interface)', ['Head of User Experience'], { no: ['Superuser Experience'] }),
  amb('en', 'usability', 'usability', ['Usability Lead']),
  amb('en', 'creative', 'creatives?', ['Creative Lead', 'Creative Director']),
  amb('en', 'researcher', 'researchers?', ['Researcher', 'Senior Researchers'], { note: 'demoted taxonomy alias researcher' }),
  amb('en', 'research', 'research', ['Rapid Research', 'Research Lead'], { note: 'demoted taxonomy alias research', no: ['Researching Things'] }),
  amb('en', 'copywriter', 'copywriters?', ['Copywriter', 'Senior Copywriters'], { note: 'demoted taxonomy alias copywriter' }),
  amb('en', 'content-strategy', 'content (?:strategists?|strategy)', ['Content Strategist', 'Content Strategy Lead']),

  // ---- exclude: clearly not a design role of the taxonomy ----
  exc('en', 'engineering', 'engineer', 'engineers?|engineering|developers?|programmers?|devops', ['Software Engineer', 'Engineering Manager', 'Frontend Developers', 'DevOps Lead'], { no: ['Engineered Wood Designer'] }),
  exc('en', 'engineering', 'tech-architect', '(?:software|solutions?|cloud|data|security|enterprise|network|technical|platform) architects?', ['Solutions Architect', 'Enterprise Architect'], { no: ['Information Architect'] }),
  exc('en', 'sales', 'sales', 'sales|account executives?|account managers?|business development|sdr|bdr|customer success', ['Sales Manager', 'Account Executive, Enterprise', 'Customer Success Lead'], { no: ['Salesforce Admin'] }),
  exc('en', 'marketing', 'marketing', 'marketing|marketeers?|social media|seo|public relations|communications?|market research', ['Product Marketing Manager', 'Content Marketing Lead', 'Market Research Analyst'], { no: ['Marketplace Lead'] }),
  exc('en', 'recruiting', 'recruiter', 'recruit(?:er|ers|ing|ment)|talent acquisition|sourcers?|headhunters?', ['Lead Recruiter | Design', 'Technical Recruiting Partner'], { no: ['Recruited Staff Designer'] }),
  exc('en', 'product-management', 'product-management', 'product (?:managers?|management|owners?)', ['Product Manager', 'Director, Product Management'], { no: ['Product Designer'] }),
  exc('en', 'graphic', 'graphic', 'graphics?|graphical', ['Graphic Designer', 'Graphics Lead'], { no: ['Photographic Designer'] }),
  exc('en', 'brand', 'brand', 'brand(?:ing)?', ['Brand Designer', 'Head of Brand', 'Branding Lead'], { no: ['Branded Content Writer'] }),
  exc('en', 'motion-art', 'motion', 'motion|animat(?:ion|ions|or|ors)|videos?|videographers?|vfx|3d|illustrat(?:ion|ions|or|ors)|photograph(?:y|er|ers)', ['Motion Designer', '3D Artist', 'Illustrator', 'Video Producer'], { no: ['Emotion Researcher'] }),
  exc('en', 'motion-art', 'art', 'art(?:ists?)?', ['Art Director', 'Concept Artist', 'Senior Artist'], { no: ['Smart Designer'] }),
  exc('en', 'physical', 'physical', 'industrial|interior(?:s)?|fashion|textiles?|jewell?ery|furniture|packaging|landscape|garments?|footwear|apparel|mechanical|electrical|electronics?|hardware|cad|pcb|automotive|architectural|architecture', ['Industrial Designer', 'Interior Designer', 'Fashion Designer', 'CAD Technician', 'PCB Layout Engineer'], { no: ['Cadence Designer'] }),
  exc('en', 'other-design', 'other-design', '(?:sound|lighting|costume|stage|set|floral|exhibition|print|surface|kitchen|bathroom|wedding|tattoo|signage|curriculum|instructional|learning experience|e learning|hair|garden) design(?:er|ers)?', ['Sound Designer', 'Lighting Designer', 'Instructional Designer', 'Learning Experience Designer', 'Set Designer'], { no: ['Learning Platform Product Designer'] }),
  exc('en', 'game', 'game', 'games?|gameplay|gaming|level design(?:er|ers)?', ['Game Designer', 'Level Designer'], { no: ['Gamekeeper'] }),
  exc('en', 'science', 'science', `scientists?|operations? research|machine learning|data (?:analysts?|engineers?|scientists?|researchers?)|clinical|laborator(?:y|ies)|biolog${WORD}|chemi(?:st|stry)|pharma${WORD}|statisticians?`, ['Research Scientist', 'Applied Data Researcher', 'Clinical Research Associate', 'Machine Learning Researcher', 'Operations Research Analyst'], { no: ['Scientific Illustrator Intern'] }),
  exc('en', 'admin', 'admin', 'accountants?|accounting|finance|financial|legal|lawyers?|counsel|paralegal|payroll|procurement|administrat(?:or|ive|ion)|office manager|people partner|hr|human resources', ['Accountant', 'Legal Counsel', 'HR Business Partner', 'Administrative Assistant'], { no: ['Hrs Designer'] }),
  exc('en', 'non-design-role', 'advocate', 'advocates?|evangelists?|producers?|support', ['Designer Advocate', 'Developer Evangelist', 'Creative Producer', 'Customer Support Agent'], { no: ['Advocacy Writer'] }),

  // ---- exclude: a design phrase names the subject or the audience of ANOTHER job (D10a-1). Each row only holds a title that also has an include. ----
  exc('en', 'engineering', 'dev', 'devs?|swe|sde|software', ['Frontend Dev - Design Systems', 'Senior Full Stack SWE, Design Systems', 'Design Systems SDE', 'Software Lead'], { no: ['Devon Lead', 'Softwareville Lead', 'Product Designer'] }),
  exc('en', 'quality', 'qa', 'qa|quality assurance|quality engineers?|(?<!usability )testers?|test automation|automation testing', ['QA Tester, UX/UI', 'Quality Assurance Specialist, UX/UI', 'Test Automation Specialist — UX/UI', 'Software Tester'], { no: ['Qatar Lead', 'Usability Tester', 'Quality Designer'] }),
  exc('en', 'analytics', 'business-intelligence', 'bi analysts?|bi developers?|business intelligence (?:analysts?|developers?|engineers?|specialists?|consultants?|managers?|architects?)|business analysts?', ['BI Analyst - UX/UI', 'Business Intelligence Analyst, Design Systems', 'Senior Business Analyst', 'Business Intelligence Manager, UX/UI'], { no: ['Bi Designer', 'Business Designer', 'UX Analyst', 'Product Designer, Business Intelligence'] }),
  exc('en', 'people', 'talent-people', 'talent|people operations?|people ops', ['Talent Partner, Product Design', 'Talent Scout — Product Design', 'People Operations Coordinator, Product Design'], { no: ['Talented Designer', 'People Designer'] }),
  // R2, G2: `assistant` is a non-design head EXCEPT as a product domain in a TAIL: exempt only when directly preceded by ai, voice, virtual, smart or
  // digital (`Product Designer, AI Assistant`) and not when it is followed by `to`, `of`, `for the`, `zu`, `de`, `a` (`à` folded) or preceded by a
  // possessive. An exempt `assistant` in the HEAD (`Virtual Assistant for Product Design`, `AI Assistant, Product Design`) is no exemption at all:
  // the word is not an allowed head word, so the closed grammar (`engine:grammar`) holds the title.
  exc('en', 'assistant', 'assistant', "(?<!(?:ai|voice|virtual|smart|digital) )assistants?|(?<='s (?:ai|voice|virtual|smart|digital) )assistants?|assistants?(?= (?:to|of|for the|zu|de|a)(?![\\p{L}\\p{N}]))|team coordinators?", ['Executive Assistant to the Head of Product Design', "Product Designer's Assistant", 'Assistant to the Product Designer', 'Product Design Team Coordinator', 'Virtual Assistant to the Product Designer', 'AI Assistant to the Product Designer', 'Voice Assistant of the Product Design Lead', 'Smart Assistant for the Product Designer', "Product Designer's Virtual Assistant", 'Chat Assistant, Product Design'], { no: ['Assistive Technology Designer', 'Coordinator Designer', 'Product Designer, AI Assistant', 'Product Designer, Voice Assistant', 'Product Designer, Smart Assistant', 'Product Designer, Digital Assistant', 'Product Designer, Virtual Assistant'] }),
  exc('en', 'customer', 'customer-facing', 'customer (?:onboarding|services?|care)|client services?', ['Customer Onboarding Manager — Design Systems', 'Customer Service Manager, Service Design', 'Client Services Lead'], { no: ['Customer Experience Designer', 'Customers Designer'] }),
  exc('en', 'education', 'education', 'instructors?|professors?|trainers?|teachers?|lecturers?|facilitators?|workshops?|courses?|bootcamps?|mentors?', ['UX/UI Course Instructor', 'UX/UI Professor', 'UX/UI Trainer', 'Design Systems Lecturer', 'UX Design Teacher', 'Product Design Workshop Facilitator', 'Design Mentor'], { no: ['Instructional Lead', 'Mentorship Lead', 'Coursework Lead'] }),
  exc('en', 'study', 'study-subject', 'participants?|medical doctors?', ['UX Research Participant', 'UX Research Medical Doctor'], { no: ['Participation Lead', 'Medical Designer'] }),
  exc('en', 'records', 'records-management', 'records? managements?|records managers?', ['Information Architect – Records Management', 'Records Manager'], { no: ['Record Designer', 'Records Designer'] }),

  // ---- exclude: PHYSICAL EVIDENCE in the title says the product is a physical good, not a digital one (D10a-2, R2, R3) ----
  // BEST EFFORT, NOT COMPLETE: a word list of physical goods can never be complete. `Product Designer - <a physical good that is not in
  // this list>` can still be `in_scope` until the D11 gold set measures it (backlog). An exempt phrase (`internal tooling`, `UI components`,
  // `physical therapy`) never exempts a physical-evidence word elsewhere in the title. `die` alone is the German article: only `dies` and a
  // manufacturing noun before `die` count.
  exc(
    'en',
    'physical-evidence',
    'physical-evidence',
    `physical(?! (?:therapy|health|fitness|activity|wellbeing|well being|rehab|rehabilitation|medicine|medical|education|exercise))|appliances?|hydraulics?|hydraulic|pneumatics?|pneumatic|kitchens?|cnc|machining|machined|welding|(?<!(?:internal|developer|dev|ml|data|platform|ai|design) )tooling|fixtures?|valves?|lighting|luminaires?|assembl(?:y|ies)|(?<!(?:ui|ux|design|systems?|interface|web|react|figma|code) )components?${NOT_UI_AFTER}|sheet metal|plastics?|injection|bicycles?|bikes?|cabinetry|chairs?|helmets?|strollers?|brakes?|braces|foundr(?:y|ies)|dies|(?:tool|stamping|forging|casting|extrusion|progressive|punch|metal|press) die|die (?:casting|cutting|making|maker|stamping|forging)|furniture|cranes?|machines?|machinery|molds?|moulds?|molding|moulding`,
    [
      'Physical Product Designer – Kitchen Appliances',
      'Product Design Specialist - Hydraulic Assemblies',
      'Product Designer, CNC Machining',
      'Product Designer (Remote - Industrial Equipment) Welding',
      'Product Designer, Tooling and Fixtures',
      'Product Designer, Valves',
      'Product Designer, Lighting',
      'Product Designer, Mechanical Components',
      'Product Designer, Sheet Metal',
      'Product Designer, Plastic Injection',
      'Product Designer – Bicycles',
      'Product Designer – Cabinetry',
      'Product Designer – Chairs',
      'Product Designer – Helmets',
      'Product Designer – Baby Strollers',
      'Product Designer, Internal Tooling - Foundry Dies',
      'Product Designer, System Components - Brake Pads',
      'Product Designer, Physical Therapy Braces',
      'Product Designer, Stamping Die',
      'Product Designer, Die Casting',
      'Product Designer – Cranes',
      'Product Designer, Packaging Machines',
      'Product Designer – Injection Molds',
    ],
    { no: ['Product Designer, Physical Therapy App', 'Physically Active Designer', 'Product Designer, Design System Components', 'Product Designer, Internal Tooling', 'Product Designer, UI Components', 'Cncs Lead', 'Die Designer', 'Produktdesigner für die Entwicklung', 'Bikeshare Lead'] },
  ),
];
