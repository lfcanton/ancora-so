// TypeScript copy of the fictional sample data from prototypes/data.js (W1).
// Do not import from prototypes/ at runtime; this module is parsed through the zod
// schema in lib/data/fixture.ts, and W10 replaces the fixture with a Blob reader.

export const SAMPLE_DATA = {
  "roles": {
    "product": "Product design",
    "uxui": "UX/UI",
    "interaction": "Interaction",
    "research": "UX research",
    "content": "Content design / UX writing",
    "systems": "Design systems",
    "service": "Service design",
    "ops": "Design ops"
  },
  "levels": [
    "Junior",
    "Mid",
    "Senior",
    "Staff",
    "Principal",
    "Manager",
    "Head",
    "Director+",
    "Not stated"
  ],
  "modes": [
    "onsite",
    "hybrid",
    "remote"
  ],
  "companies": [
    {
      "id": "c1",
      "name": "Lumen Health",
      "ats": "Greenhouse",
      "country": "DE",
      "checkedHoursAgo": 1.2,
      "status": "active",
      "open": 2,
      "industry": "Health",
      "mark": {
        "color": "#2f9e8f",
        "shape": "circle"
      },
      "founded": 2016,
      "hq": "Berlin",
      "size": "201–500",
      "website": "lumenhealth.example",
      "sizeYear": 2025
    },
    {
      "id": "c2",
      "name": "Fjordpay",
      "ats": "Ashby",
      "country": "NO",
      "checkedHoursAgo": 0.6,
      "status": "active",
      "open": 2,
      "industry": "Fintech",
      "mark": {
        "color": "#3b5bdb",
        "shape": "bars"
      },
      "founded": 2019,
      "hq": "Oslo",
      "size": "51–200",
      "website": "fjordpay.example",
      "sizeYear": 2025
    },
    {
      "id": "c3",
      "name": "Northwind Mobility",
      "ats": "Personio",
      "country": "DE",
      "checkedHoursAgo": 2.4,
      "status": "active",
      "open": 2,
      "industry": "Mobility",
      "mark": {
        "color": "#f08c00",
        "shape": "tri"
      },
      "founded": 2012,
      "hq": "Munich",
      "size": "501–1,000",
      "website": "northwindmobility.example",
      "sizeYear": 2025
    },
    {
      "id": "c4",
      "name": "Quillstack",
      "ats": "Lever",
      "country": "GB",
      "checkedHoursAgo": 1.8,
      "status": "active",
      "open": 2,
      "industry": "Software & SaaS",
      "mark": {
        "color": "#7048e8",
        "shape": "square"
      },
      "founded": 2018,
      "hq": "London",
      "size": "51–200",
      "website": "quillstack.example",
      "sizeYear": 2025
    },
    {
      "id": "c5",
      "name": "Orbit Freight",
      "ats": "Workday",
      "country": "NL",
      "checkedHoursAgo": 7.1,
      "status": "active",
      "open": 1,
      "industry": "Logistics",
      "mark": {
        "color": "#1c7ed6",
        "shape": "ring"
      },
      "founded": 1998,
      "hq": "Rotterdam",
      "size": "1,001–5,000",
      "website": "orbitfreight.example",
      "sizeYear": 2025
    },
    {
      "id": "c6",
      "name": "Pantry & Co",
      "ats": "Teamtailor",
      "country": "SE",
      "checkedHoursAgo": 3.3,
      "status": "active",
      "open": 1,
      "industry": "Food & retail",
      "mark": {
        "color": "#e8590c",
        "shape": "circle"
      },
      "founded": 2015,
      "hq": "Stockholm",
      "size": "201–500",
      "website": "pantryco.example",
      "sizeYear": 2025
    },
    {
      "id": "c7",
      "name": "Halcyon Bank",
      "ats": "Workday",
      "country": "GB",
      "checkedHoursAgo": 4,
      "status": "active",
      "open": 2,
      "industry": "Banking & insurance",
      "mark": {
        "color": "#0b7285",
        "shape": "square"
      },
      "founded": 1972,
      "hq": "London",
      "size": "5,001+",
      "website": "halcyonbank.example",
      "sizeYear": 2025
    },
    {
      "id": "c8",
      "name": "Tessellate",
      "ats": "Ashby",
      "country": "US",
      "checkedHoursAgo": 0.9,
      "status": "active",
      "open": 2,
      "industry": "AI & data",
      "mark": {
        "color": "#212529",
        "shape": "tri"
      },
      "founded": 2021,
      "hq": "New York",
      "size": "51–200",
      "website": "tessellate.example",
      "sizeYear": 2025
    },
    {
      "id": "c9",
      "name": "Verdant Energy",
      "ats": "Recruitee",
      "country": "NL",
      "checkedHoursAgo": 2.1,
      "status": "active",
      "open": 2,
      "industry": "Energy",
      "mark": {
        "color": "#2b8a3e",
        "shape": "bars"
      },
      "founded": 2017,
      "hq": "Amsterdam",
      "size": "201–500",
      "website": "verdantenergy.example",
      "sizeYear": 2025
    },
    {
      "id": "c10",
      "name": "Mosaic Learning",
      "ats": "Greenhouse",
      "country": "ES",
      "checkedHoursAgo": 1.4,
      "status": "active",
      "open": 2,
      "industry": "Education",
      "mark": {
        "color": "#c2255c",
        "shape": "ring"
      },
      "founded": 2014,
      "hq": "Madrid",
      "size": "201–500",
      "website": "mosaiclearning.example",
      "sizeYear": 2025
    },
    {
      "id": "c11",
      "name": "Kettle Studio",
      "ats": "Workable",
      "country": "PT",
      "checkedHoursAgo": 5.2,
      "status": "active",
      "open": 1,
      "industry": null,
      "mark": null,
      "founded": null,
      "hq": null,
      "size": null,
      "website": "kettlestudio.example",
      "sizeYear": null
    },
    {
      "id": "c12",
      "name": "Aurelia Travel",
      "ats": "SmartRecruiters",
      "country": "FR",
      "checkedHoursAgo": 2.9,
      "status": "active",
      "open": 2,
      "industry": "Travel",
      "mark": {
        "color": "#1971c2",
        "shape": "tri"
      },
      "founded": 2008,
      "hq": "Paris",
      "size": "1,001–5,000",
      "website": "aureliatravel.example",
      "sizeYear": 2025
    },
    {
      "id": "c13",
      "name": "Brightline Insurance",
      "ats": "Personio",
      "country": "AT",
      "checkedHoursAgo": 1.1,
      "status": "active",
      "open": 2,
      "industry": "Banking & insurance",
      "mark": {
        "color": "#5f3dc4",
        "shape": "circle"
      },
      "founded": 1961,
      "hq": "Vienna",
      "size": "1,001–5,000",
      "website": "brightlineinsurance.example",
      "sizeYear": 2025
    },
    {
      "id": "c14",
      "name": "Cobalt Robotics Lab",
      "ats": "Lever",
      "country": "US",
      "checkedHoursAgo": 3.7,
      "status": "active",
      "open": 1,
      "industry": "Robotics & hardware",
      "mark": {
        "color": "#495057",
        "shape": "bars"
      },
      "founded": 2019,
      "hq": "Austin",
      "size": "51–200",
      "website": "cobaltroboticslab.example",
      "sizeYear": 2025
    },
    {
      "id": "c15",
      "name": "Sundial Maps",
      "ats": "Greenhouse",
      "country": "CH",
      "checkedHoursAgo": 0.4,
      "status": "active",
      "open": 2,
      "industry": "Software & SaaS",
      "mark": {
        "color": "#d9480f",
        "shape": "ring"
      },
      "founded": 2011,
      "hq": "Zurich",
      "size": "201–500",
      "website": "sundialmaps.example",
      "sizeYear": 2025
    },
    {
      "id": "c16",
      "name": "Gridline Analytics",
      "ats": "Ashby",
      "country": "IE",
      "checkedHoursAgo": 6.5,
      "status": "active",
      "open": 2,
      "industry": "AI & data",
      "mark": {
        "color": "#0c8599",
        "shape": "square"
      },
      "founded": 2020,
      "hq": "Dublin",
      "size": "11–50",
      "website": "gridlineanalytics.example",
      "sizeYear": 2025
    },
    {
      "id": "c17",
      "name": "Parcelo",
      "ats": "Teamtailor",
      "country": "DK",
      "checkedHoursAgo": 30,
      "status": "unreachable",
      "open": 0,
      "industry": "Logistics",
      "mark": null,
      "founded": null,
      "hq": null,
      "size": null,
      "website": "parcelo.example",
      "sizeYear": null
    },
    {
      "id": "c18",
      "name": "Meridian Games",
      "ats": "Recruitee",
      "country": "FI",
      "checkedHoursAgo": null,
      "status": "checking",
      "open": 0,
      "industry": "Gaming",
      "mark": {
        "color": "#9c36b5",
        "shape": "tri"
      },
      "founded": 2016,
      "hq": "Helsinki",
      "size": "51–200",
      "website": "meridiangames.example",
      "sizeYear": 2025
    },
    {
      "id": "c19",
      "name": "Saltmarsh Foods",
      "ats": "Workable",
      "country": "IT",
      "checkedHoursAgo": 2.6,
      "status": "active",
      "open": 1,
      "industry": "Food & retail",
      "mark": null,
      "founded": 1994,
      "hq": "Milan",
      "size": "201–500",
      "website": "saltmarshfoods.example",
      "sizeYear": 2025
    },
    {
      "id": "c20",
      "name": "Kiwi Ledger",
      "ats": "Lever",
      "country": "NZ",
      "checkedHoursAgo": 1.9,
      "status": "active",
      "open": 1,
      "industry": "Fintech",
      "mark": {
        "color": "#2f9e44",
        "shape": "circle"
      },
      "founded": 2017,
      "hq": "Auckland",
      "size": "51–200",
      "website": "kiwiledger.example",
      "sizeYear": 2025
    }
  ],
  "postings": [
    {
      "id": "p1",
      "companyId": "c1",
      "title": "Senior Product Designer",
      "role": "product",
      "level": "Senior",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Berlin",
          "country": "DE",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 75000,
        "max": 90000,
        "cur": "EUR",
        "per": "year"
      },
      "postedDaysAgo": 2,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Patient app",
      "checkedHoursAgo": 1.2,
      "ats": "Greenhouse",
      "firstSeenDaysAgo": 1.8,
      "experience": {
        "min": 5,
        "max": null
      },
      "languages": [
        "English",
        "German"
      ],
      "visa": null,
      "relocation": "No relocation",
      "tools": [
        "Framer",
        "Jira"
      ],
      "hours": null,
      "summary": "Design the patient app's booking and results flows with a PM and four engineers.",
      "focus": [
        "Mobile",
        "Health",
        "B2C"
      ],
      "skills": [
        "Workshop facilitation",
        "Data-informed design",
        "Interaction design",
        "Prototyping"
      ],
      "portfolio": "Portfolio required",
      "interview": "4 stages, including a take-home task",
      "reportsTo": "Head of Design",
      "equity": "Equity offered",
      "applyByDays": null
    },
    {
      "id": "p2",
      "companyId": "c2",
      "title": "Product Designer, Payments",
      "role": "product",
      "level": "Mid",
      "mode": "remote",
      "remoteFrom": "Europe",
      "locations": [
        {
          "city": "Oslo",
          "country": "NO",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 650000,
        "max": 780000,
        "cur": "NOK",
        "per": "year"
      },
      "postedDaysAgo": 1,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Payments",
      "checkedHoursAgo": 0.6,
      "ats": "Ashby",
      "firstSeenDaysAgo": 0.9,
      "experience": {
        "min": 2,
        "max": 4
      },
      "languages": [
        "English"
      ],
      "visa": "No sponsorship",
      "relocation": "Relocation support",
      "tools": [
        "FigJam",
        "Figma",
        "Framer",
        "Maze"
      ],
      "hours": null,
      "summary": "Own payment and payout screens for small businesses across web and mobile.",
      "focus": [
        "Payments",
        "B2B",
        "Web"
      ],
      "skills": [
        "Design systems",
        "Data-informed design",
        "Interaction design"
      ],
      "portfolio": null,
      "interview": "3 stages, including a portfolio review",
      "reportsTo": null,
      "equity": "Equity offered",
      "applyByDays": 12
    },
    {
      "id": "p3",
      "companyId": "c3",
      "title": "UX Designer (m/w/d)",
      "role": "uxui",
      "level": "Mid",
      "mode": "onsite",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Munich",
          "country": "DE",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 4,
      "postedSource": "first_seen",
      "employment": "Full-time",
      "department": null,
      "checkedHoursAgo": 2.4,
      "ats": "Personio",
      "firstSeenDaysAgo": 4,
      "experience": {
        "min": 2,
        "max": 4
      },
      "languages": [
        "English",
        "German"
      ],
      "visa": "No sponsorship",
      "relocation": "Relocation support",
      "tools": null,
      "hours": null,
      "summary": "Redesign the ride booking flow in the rider app, working closely with research.",
      "focus": [
        "Mobile",
        "Mobility",
        "B2C"
      ],
      "skills": [
        "Prototyping",
        "Visual design",
        "Accessibility",
        "Design systems"
      ],
      "portfolio": "Portfolio required",
      "interview": "3 stages, including a portfolio review",
      "reportsTo": null,
      "equity": "Equity offered",
      "applyByDays": null
    },
    {
      "id": "p4",
      "companyId": "c4",
      "title": "Staff Product Designer, Design Systems",
      "role": "systems",
      "level": "Staff",
      "mode": "remote",
      "remoteFrom": "Europe",
      "locations": [
        {
          "city": "London",
          "country": "GB",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 95000,
        "max": 115000,
        "cur": "GBP",
        "per": "year"
      },
      "postedDaysAgo": 0.3,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Platform",
      "checkedHoursAgo": 1.8,
      "ats": "Lever",
      "firstSeenDaysAgo": 0.3,
      "experience": null,
      "languages": [
        "English"
      ],
      "visa": "No sponsorship",
      "relocation": "Relocation support",
      "tools": [
        "Dovetail",
        "Jira",
        "Notion",
        "Protopie"
      ],
      "hours": null,
      "summary": "Lead the component library and its adoption across four product teams.",
      "focus": [
        "Design systems",
        "Platform",
        "Web"
      ],
      "skills": [
        "Tokens",
        "Documentation",
        "Front-end awareness"
      ],
      "portfolio": "Portfolio required",
      "interview": null,
      "reportsTo": "Head of Design",
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p5",
      "companyId": "c5",
      "title": "Senior UX Researcher",
      "role": "research",
      "level": "Senior",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Rotterdam",
          "country": "NL",
          "region": "Europe"
        },
        {
          "city": "Amsterdam",
          "country": "NL",
          "region": "Europe"
        },
        {
          "city": "Utrecht",
          "country": "NL",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 6,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Customer insights",
      "checkedHoursAgo": 7.1,
      "ats": "Workday",
      "firstSeenDaysAgo": 5.4,
      "experience": {
        "min": 5,
        "max": null
      },
      "languages": null,
      "visa": null,
      "relocation": "No relocation",
      "tools": null,
      "hours": null,
      "summary": "Plan and run studies on how freight customers track shipments, from interviews to surveys.",
      "focus": [
        "Research",
        "Logistics",
        "B2B"
      ],
      "skills": [
        "Synthesis",
        "Surveys",
        "Interviews"
      ],
      "portfolio": "Portfolio or case study required",
      "interview": null,
      "reportsTo": null,
      "equity": "Equity offered",
      "applyByDays": null
    },
    {
      "id": "p6",
      "companyId": "c6",
      "title": "Content Designer",
      "role": "content",
      "level": "Mid",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Stockholm",
          "country": "SE",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 9,
      "postedSource": "first_seen",
      "employment": "Full-time",
      "department": null,
      "checkedHoursAgo": 3.3,
      "ats": "Teamtailor",
      "firstSeenDaysAgo": 9,
      "experience": {
        "min": 2,
        "max": 4
      },
      "languages": [
        "English"
      ],
      "visa": null,
      "relocation": "Relocation support",
      "tools": null,
      "hours": null,
      "summary": "Write in-product copy and guidance for ordering and checkout.",
      "focus": [
        "Content",
        "E-commerce"
      ],
      "skills": null,
      "portfolio": "Portfolio or case study required",
      "interview": null,
      "reportsTo": "Design Lead",
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p7",
      "companyId": "c7",
      "title": "Lead Service Designer",
      "role": "service",
      "level": "Staff",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "London",
          "country": "GB",
          "region": "Europe"
        },
        {
          "city": "Edinburgh",
          "country": "GB",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 80000,
        "max": 95000,
        "cur": "GBP",
        "per": "year"
      },
      "postedDaysAgo": 12,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Retail banking",
      "checkedHoursAgo": 4,
      "ats": "Workday",
      "firstSeenDaysAgo": 10.8,
      "experience": {
        "min": 7,
        "max": null
      },
      "languages": null,
      "visa": "Sponsors visas",
      "relocation": null,
      "tools": [
        "FigJam",
        "Figma",
        "Protopie",
        "Storybook"
      ],
      "hours": null,
      "summary": null,
      "focus": [
        "Service design",
        "Banking"
      ],
      "skills": null,
      "portfolio": "Portfolio or case study required",
      "interview": "5 stages",
      "reportsTo": "Head of Design",
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p8",
      "companyId": "c8",
      "title": "Principal Product Designer, AI",
      "role": "product",
      "level": "Principal",
      "mode": "remote",
      "remoteFrom": "North America",
      "locations": [
        {
          "city": "New York",
          "country": "US",
          "region": "North America"
        }
      ],
      "salary": {
        "min": 210000,
        "max": 260000,
        "cur": "USD",
        "per": "year"
      },
      "postedDaysAgo": 3,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Applied AI",
      "checkedHoursAgo": 0.9,
      "ats": "Ashby",
      "firstSeenDaysAgo": 2.7,
      "experience": {
        "min": 10,
        "max": null
      },
      "languages": [
        "English"
      ],
      "visa": null,
      "relocation": "No relocation",
      "tools": [
        "FigJam",
        "Maze",
        "Miro",
        "Protopie"
      ],
      "hours": "Within UTC−1 to UTC+3",
      "summary": "Shape the first version of AI features in an analytics product, from zero to launch.",
      "focus": [
        "AI",
        "0→1",
        "B2B"
      ],
      "skills": [
        "Interaction design",
        "User research",
        "Workshop facilitation"
      ],
      "portfolio": null,
      "interview": "5 stages",
      "reportsTo": "VP Design",
      "equity": "Equity offered",
      "applyByDays": 26
    },
    {
      "id": "p9",
      "companyId": "c9",
      "title": "Interaction Designer, Energy App",
      "role": "interaction",
      "level": "Mid",
      "mode": "remote",
      "remoteFrom": "Netherlands",
      "locations": [
        {
          "city": "Amsterdam",
          "country": "NL",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 4200,
        "max": 5300,
        "cur": "EUR",
        "per": "month"
      },
      "postedDaysAgo": 5,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": null,
      "checkedHoursAgo": 2.1,
      "ats": "Recruitee",
      "firstSeenDaysAgo": 4.5,
      "experience": null,
      "languages": [
        "English"
      ],
      "visa": null,
      "relocation": "Relocation support",
      "tools": [
        "FigJam",
        "Protopie"
      ],
      "hours": "Overlap with CET 10:00–15:00",
      "summary": "Design the household energy app's usage dashboards and alerts.",
      "focus": [
        "Mobile",
        "Energy",
        "Data viz"
      ],
      "skills": [
        "Mobile patterns",
        "Prototyping",
        "Interaction design",
        "Motion"
      ],
      "portfolio": "Portfolio required",
      "interview": "3 stages, including a portfolio review",
      "reportsTo": "Design Lead",
      "equity": "Equity offered",
      "applyByDays": null
    },
    {
      "id": "p10",
      "companyId": "c10",
      "title": "Diseñador/a de Producto Senior",
      "role": "product",
      "level": "Senior",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Madrid",
          "country": "ES",
          "region": "Europe"
        },
        {
          "city": "Barcelona",
          "country": "ES",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 48000,
        "max": 58000,
        "cur": "EUR",
        "per": "year"
      },
      "postedDaysAgo": 2,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Learning platform",
      "checkedHoursAgo": 1.4,
      "ats": "Greenhouse",
      "firstSeenDaysAgo": 1.8,
      "experience": null,
      "languages": [
        "Spanish",
        "English"
      ],
      "visa": "No sponsorship",
      "relocation": "No relocation",
      "tools": [
        "Framer",
        "Miro"
      ],
      "hours": null,
      "summary": "Lead design for the course player and learner progress on web.",
      "focus": [
        "Education",
        "Web",
        "B2C"
      ],
      "skills": [
        "User research",
        "Data-informed design",
        "Workshop facilitation",
        "Design systems"
      ],
      "portfolio": "Portfolio or case study required",
      "interview": null,
      "reportsTo": null,
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p11",
      "companyId": "c11",
      "title": "UI Designer (Freelance, 6 months)",
      "role": "uxui",
      "level": "Not stated",
      "mode": "remote",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Lisbon",
          "country": "PT",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 350,
        "max": 450,
        "cur": "EUR",
        "per": "day"
      },
      "postedDaysAgo": 14,
      "postedSource": "first_seen",
      "employment": "Contract",
      "department": null,
      "checkedHoursAgo": 5.2,
      "ats": "Workable",
      "firstSeenDaysAgo": 14,
      "experience": null,
      "languages": null,
      "visa": null,
      "relocation": null,
      "tools": null,
      "hours": "Within UTC−1 to UTC+3",
      "summary": "Produce UI for a marketing site and a mobile app over a six-month contract.",
      "focus": [
        "Contract",
        "Web"
      ],
      "skills": [
        "Accessibility",
        "Visual design",
        "Design systems"
      ],
      "portfolio": "Portfolio or case study required",
      "interview": null,
      "reportsTo": null,
      "equity": "Equity offered",
      "applyByDays": null
    },
    {
      "id": "p12",
      "companyId": "c12",
      "title": "Head of Design",
      "role": "product",
      "level": "Head",
      "mode": "onsite",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Paris",
          "country": "FR",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 21,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Product",
      "checkedHoursAgo": 2.9,
      "ats": "SmartRecruiters",
      "firstSeenDaysAgo": 18.9,
      "experience": {
        "min": 8,
        "max": null
      },
      "languages": [
        "French",
        "English"
      ],
      "visa": "Sponsors visas",
      "relocation": null,
      "tools": [
        "Miro",
        "Storybook"
      ],
      "hours": null,
      "summary": "Build and lead the design team of a travel booking product.",
      "focus": [
        "Leadership",
        "Travel"
      ],
      "skills": [
        "User research",
        "Workshop facilitation",
        "Data-informed design"
      ],
      "portfolio": "Portfolio required",
      "interview": "4 stages, including a take-home task",
      "reportsTo": "CPO",
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p13",
      "companyId": "c13",
      "title": "Junior UX/UI Designer",
      "role": "uxui",
      "level": "Junior",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Vienna",
          "country": "AT",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 42000,
        "max": 48000,
        "cur": "EUR",
        "per": "year"
      },
      "postedDaysAgo": 1,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": null,
      "checkedHoursAgo": 1.1,
      "ats": "Personio",
      "firstSeenDaysAgo": 0.9,
      "experience": {
        "min": 0,
        "max": 2
      },
      "languages": [
        "English"
      ],
      "visa": "No sponsorship",
      "relocation": "No relocation",
      "tools": [
        "Dovetail",
        "Figma",
        "Storybook"
      ],
      "hours": null,
      "summary": "Support the claims team with UI work across the customer portal.",
      "focus": [
        "Insurance",
        "Web"
      ],
      "skills": [
        "Visual design",
        "Design systems",
        "Responsive design"
      ],
      "portfolio": null,
      "interview": null,
      "reportsTo": null,
      "equity": null,
      "applyByDays": 26
    },
    {
      "id": "p14",
      "companyId": "c14",
      "title": "Senior Product Designer, Robotics Fleet",
      "role": "product",
      "level": "Senior",
      "mode": "onsite",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Austin",
          "country": "US",
          "region": "North America"
        }
      ],
      "salary": {
        "min": 150000,
        "max": 180000,
        "cur": "USD",
        "per": "year"
      },
      "postedDaysAgo": 8,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Fleet tools",
      "checkedHoursAgo": 3.7,
      "ats": "Lever",
      "firstSeenDaysAgo": 7.2,
      "experience": {
        "min": 5,
        "max": null
      },
      "languages": [
        "English"
      ],
      "visa": "Sponsors visas",
      "relocation": "Relocation support",
      "tools": [
        "Protopie",
        "Storybook"
      ],
      "hours": null,
      "summary": "Design tools that operators use to monitor a robot fleet.",
      "focus": [
        "Internal tools",
        "Robotics"
      ],
      "skills": [
        "Design systems",
        "Workshop facilitation",
        "Prototyping",
        "Interaction design"
      ],
      "portfolio": null,
      "interview": "4 stages, including a take-home task",
      "reportsTo": "Head of Design",
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p15",
      "companyId": "c15",
      "title": "Product Designer, Maps",
      "role": "product",
      "level": "Mid",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Zurich",
          "country": "CH",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 110000,
        "max": 130000,
        "cur": "CHF",
        "per": "year"
      },
      "postedDaysAgo": 0.5,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Maps",
      "checkedHoursAgo": 0.4,
      "ats": "Greenhouse",
      "firstSeenDaysAgo": 0.5,
      "experience": null,
      "languages": [
        "English"
      ],
      "visa": "No sponsorship",
      "relocation": "No relocation",
      "tools": [
        "Framer",
        "Miro"
      ],
      "hours": null,
      "summary": "Design map search and place pages in a consumer maps app.",
      "focus": [
        "Maps",
        "Mobile",
        "B2C"
      ],
      "skills": null,
      "portfolio": null,
      "interview": null,
      "reportsTo": "Design Lead",
      "equity": null,
      "applyByDays": 12
    },
    {
      "id": "p16",
      "companyId": "c16",
      "title": "Design Ops Manager",
      "role": "ops",
      "level": "Senior",
      "mode": "remote",
      "remoteFrom": "Anywhere",
      "locations": [
        {
          "city": "Dublin",
          "country": "IE",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 4,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Design",
      "checkedHoursAgo": 6.5,
      "ats": "Ashby",
      "firstSeenDaysAgo": 3.6,
      "experience": {
        "min": 5,
        "max": null
      },
      "languages": [
        "English"
      ],
      "visa": "No sponsorship",
      "relocation": null,
      "tools": [
        "Framer",
        "Jira"
      ],
      "hours": "Overlap with CET 10:00–15:00",
      "summary": "Run design operations: tooling, rituals and hiring support for the design team.",
      "focus": [
        "Design ops"
      ],
      "skills": null,
      "portfolio": "Portfolio or case study required",
      "interview": "5 stages",
      "reportsTo": null,
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p17",
      "companyId": "c19",
      "title": "Packaging & Product Designer",
      "role": "product",
      "level": "Not stated",
      "mode": null,
      "remoteFrom": null,
      "locations": [
        {
          "city": "Milan",
          "country": "IT",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 70,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": null,
      "checkedHoursAgo": 2.6,
      "ats": "Workable",
      "firstSeenDaysAgo": 63,
      "experience": null,
      "languages": null,
      "visa": null,
      "relocation": null,
      "tools": null,
      "hours": null,
      "summary": null,
      "focus": null,
      "skills": null,
      "portfolio": null,
      "interview": null,
      "reportsTo": null,
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p18",
      "companyId": "c1",
      "title": "Senior Product Designer",
      "role": "product",
      "level": "Senior",
      "mode": "remote",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Auckland",
          "country": "NZ",
          "region": "Asia-Pacific"
        }
      ],
      "salary": {
        "min": 140000,
        "max": 165000,
        "cur": "NZD",
        "per": "year"
      },
      "postedDaysAgo": 6,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": null,
      "checkedHoursAgo": 1.9,
      "ats": "Lever",
      "firstSeenDaysAgo": 5.4,
      "experience": null,
      "languages": null,
      "visa": null,
      "relocation": null,
      "tools": [
        "Lottie",
        "Maze",
        "Miro",
        "Notion"
      ],
      "hours": null,
      "summary": "Own end-to-end product design for an accounting app for small businesses.",
      "focus": [
        "Fintech",
        "B2B"
      ],
      "skills": [
        "Design systems",
        "User research",
        "Data-informed design",
        "Prototyping"
      ],
      "portfolio": "Portfolio or case study required",
      "interview": "3 stages, including a portfolio review",
      "reportsTo": null,
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p19",
      "companyId": "c1",
      "title": "UX Research Intern",
      "role": "research",
      "level": "Junior",
      "mode": "onsite",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Berlin",
          "country": "DE",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 1800,
        "max": 1800,
        "cur": "EUR",
        "per": "month"
      },
      "postedDaysAgo": 3,
      "postedSource": "posted",
      "employment": "Internship",
      "department": null,
      "checkedHoursAgo": 1.2,
      "ats": "Greenhouse",
      "firstSeenDaysAgo": 2.7,
      "experience": null,
      "languages": null,
      "visa": "No sponsorship",
      "relocation": "No relocation",
      "tools": null,
      "hours": null,
      "summary": "Assist the research team with recruiting, sessions and synthesis.",
      "focus": [
        "Research",
        "Internship"
      ],
      "skills": [
        "Surveys",
        "Usability testing",
        "Interviews",
        "Synthesis"
      ],
      "portfolio": "Portfolio or case study required",
      "interview": null,
      "reportsTo": "Senior Product Designer",
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p20",
      "companyId": "c4",
      "title": "UX Writer",
      "role": "content",
      "level": "Mid",
      "mode": "remote",
      "remoteFrom": "United Kingdom",
      "locations": [
        {
          "city": "Manchester",
          "country": "GB",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 11,
      "postedSource": "first_seen",
      "employment": "Part-time",
      "department": null,
      "checkedHoursAgo": 1.8,
      "ats": "Lever",
      "firstSeenDaysAgo": 11,
      "experience": {
        "min": 2,
        "max": 4
      },
      "languages": [
        "English"
      ],
      "visa": "No sponsorship",
      "relocation": "Relocation support",
      "tools": null,
      "hours": "Within UTC−1 to UTC+3",
      "summary": "Write UX copy for the core product, part-time.",
      "focus": [
        "Content",
        "SaaS"
      ],
      "skills": null,
      "portfolio": "Portfolio or case study required",
      "interview": null,
      "reportsTo": "Design Lead",
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p21",
      "companyId": "c8",
      "title": "Product Design Manager",
      "role": "product",
      "level": "Manager",
      "mode": "remote",
      "remoteFrom": "Anywhere",
      "locations": [
        {
          "city": "San Francisco",
          "country": "US",
          "region": "North America"
        }
      ],
      "salary": {
        "min": 230000,
        "max": 275000,
        "cur": "USD",
        "per": "year"
      },
      "postedDaysAgo": 16,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Core product",
      "checkedHoursAgo": 0.9,
      "ats": "Ashby",
      "firstSeenDaysAgo": 14.4,
      "experience": {
        "min": 6,
        "max": null
      },
      "languages": [
        "English"
      ],
      "visa": "Sponsors visas",
      "relocation": null,
      "tools": [
        "Dovetail",
        "Framer",
        "Jira"
      ],
      "hours": "Overlap with CET 10:00–15:00",
      "summary": "Manage a team of five product designers across the core product.",
      "focus": [
        "Management",
        "AI"
      ],
      "skills": [
        "Design systems",
        "User research",
        "Data-informed design",
        "Prototyping"
      ],
      "portfolio": null,
      "interview": "3 stages, including a portfolio review",
      "reportsTo": "Head of Design",
      "equity": "Equity offered",
      "applyByDays": 12
    },
    {
      "id": "p22",
      "companyId": "c2",
      "title": "Senior Product Designer, Onboarding",
      "role": "product",
      "level": "Senior",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Oslo",
          "country": "NO",
          "region": "Europe"
        },
        {
          "city": "Stockholm",
          "country": "SE",
          "region": "Europe"
        },
        {
          "city": "Copenhagen",
          "country": "DK",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 7,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Growth",
      "checkedHoursAgo": 0.6,
      "ats": "Ashby",
      "firstSeenDaysAgo": 6.3,
      "experience": {
        "min": 5,
        "max": null
      },
      "languages": [
        "English",
        "Norwegian"
      ],
      "visa": "No sponsorship",
      "relocation": "Relocation support",
      "tools": null,
      "hours": null,
      "summary": "Improve sign-up and first-week onboarding for business accounts.",
      "focus": [
        "Onboarding",
        "Payments",
        "Growth"
      ],
      "skills": [
        "User research",
        "Workshop facilitation",
        "Design systems",
        "Prototyping"
      ],
      "portfolio": null,
      "interview": "5 stages",
      "reportsTo": null,
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p23",
      "companyId": "c10",
      "title": "Product Designer",
      "role": "product",
      "level": "Mid",
      "mode": "remote",
      "remoteFrom": "Spain",
      "locations": [
        {
          "city": "Valencia",
          "country": "ES",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 1,
      "postedSource": "first_seen",
      "employment": "Full-time",
      "department": null,
      "checkedHoursAgo": 1.4,
      "ats": "Greenhouse",
      "firstSeenDaysAgo": 1,
      "experience": {
        "min": 2,
        "max": 4
      },
      "languages": [
        "English"
      ],
      "visa": null,
      "relocation": "Relocation support",
      "tools": null,
      "hours": null,
      "summary": "Design features for the learning app's mobile and web clients.",
      "focus": [
        "Education",
        "Mobile"
      ],
      "skills": [
        "User research",
        "Prototyping",
        "Design systems",
        "Data-informed design"
      ],
      "portfolio": "Portfolio or case study required",
      "interview": null,
      "reportsTo": null,
      "equity": "Equity offered",
      "applyByDays": null
    },
    {
      "id": "p24",
      "companyId": "c13",
      "title": "Senior UX Designer, Claims",
      "role": "uxui",
      "level": "Senior",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Graz",
          "country": "AT",
          "region": "Europe"
        },
        {
          "city": "Vienna",
          "country": "AT",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 62000,
        "max": 72000,
        "cur": "EUR",
        "per": "year"
      },
      "postedDaysAgo": 64,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Claims",
      "checkedHoursAgo": 1.1,
      "ats": "Personio",
      "firstSeenDaysAgo": 57.6,
      "experience": {
        "min": 5,
        "max": null
      },
      "languages": [
        "English"
      ],
      "visa": null,
      "relocation": null,
      "tools": null,
      "hours": null,
      "summary": "Redesign the claims journey in the customer portal.",
      "focus": [
        "Insurance",
        "Web"
      ],
      "skills": [
        "Responsive design",
        "Visual design",
        "Design systems",
        "Prototyping"
      ],
      "portfolio": "Portfolio required",
      "interview": null,
      "reportsTo": "Head of Design",
      "equity": null,
      "applyByDays": 26
    },
    {
      "id": "p25",
      "companyId": "c3",
      "title": "Lead Product Designer",
      "role": "product",
      "level": "Staff",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Hamburg",
          "country": "DE",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 2,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Ride booking",
      "checkedHoursAgo": 2.4,
      "ats": "Personio",
      "firstSeenDaysAgo": 1.8,
      "experience": null,
      "languages": [
        "English",
        "German"
      ],
      "visa": "No sponsorship",
      "relocation": null,
      "tools": [
        "FigJam",
        "Lottie",
        "Notion"
      ],
      "hours": null,
      "summary": "Lead design for ride booking and set the craft bar for the team.",
      "focus": [
        "Mobility",
        "Mobile"
      ],
      "skills": [
        "User research",
        "Data-informed design",
        "Workshop facilitation",
        "Design systems"
      ],
      "portfolio": "Portfolio required",
      "interview": "3 stages, including a portfolio review",
      "reportsTo": null,
      "equity": null,
      "applyByDays": 26
    },
    {
      "id": "p26",
      "companyId": "c9",
      "title": "Service Designer",
      "role": "service",
      "level": "Mid",
      "mode": "onsite",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Utrecht",
          "country": "NL",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 18,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": null,
      "checkedHoursAgo": 2.1,
      "ats": "Recruitee",
      "firstSeenDaysAgo": 16.2,
      "experience": {
        "min": 2,
        "max": 4
      },
      "languages": [
        "English"
      ],
      "visa": null,
      "relocation": "Relocation support",
      "tools": [
        "FigJam",
        "Figma",
        "Miro",
        "Storybook"
      ],
      "hours": null,
      "summary": null,
      "focus": [
        "Service design",
        "Energy"
      ],
      "skills": [
        "Journey mapping",
        "Workshop facilitation",
        "Service blueprints"
      ],
      "portfolio": "Portfolio or case study required",
      "interview": "3 stages, including a portfolio review",
      "reportsTo": null,
      "equity": "Equity offered",
      "applyByDays": null
    },
    {
      "id": "p27",
      "companyId": "c15",
      "title": "Design Systems Designer",
      "role": "systems",
      "level": "Senior",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Zurich",
          "country": "CH",
          "region": "Europe"
        },
        {
          "city": "Berlin",
          "country": "DE",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 9,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Platform",
      "checkedHoursAgo": 0.4,
      "ats": "Greenhouse",
      "firstSeenDaysAgo": 8.1,
      "experience": null,
      "languages": [
        "English",
        "German"
      ],
      "visa": null,
      "relocation": null,
      "tools": [
        "Jira",
        "Lottie",
        "Notion",
        "Storybook"
      ],
      "hours": null,
      "summary": "Maintain and extend the design system used by the maps and booking teams.",
      "focus": [
        "Design systems",
        "Platform"
      ],
      "skills": [
        "Accessibility",
        "Tokens",
        "Documentation"
      ],
      "portfolio": "Portfolio required",
      "interview": null,
      "reportsTo": "Head of Design",
      "equity": null,
      "applyByDays": 26
    },
    {
      "id": "p28",
      "companyId": "c16",
      "title": "Product Designer (Data Viz)",
      "role": "product",
      "level": "Mid",
      "mode": "remote",
      "remoteFrom": "Europe",
      "locations": [
        {
          "city": "Dublin",
          "country": "IE",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 70000,
        "max": 85000,
        "cur": "EUR",
        "per": "year"
      },
      "postedDaysAgo": 0.8,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Insights",
      "checkedHoursAgo": 6.5,
      "ats": "Ashby",
      "firstSeenDaysAgo": 0.7,
      "experience": {
        "min": 2,
        "max": 4
      },
      "languages": null,
      "visa": "Sponsors visas",
      "relocation": null,
      "tools": null,
      "hours": "Within UTC−1 to UTC+3",
      "summary": "Design charts and analysis views in a data product.",
      "focus": [
        "Data viz",
        "B2B",
        "AI"
      ],
      "skills": null,
      "portfolio": "Portfolio required",
      "interview": "3 stages, including a portfolio review",
      "reportsTo": "Design Lead",
      "equity": null,
      "applyByDays": null
    },
    {
      "id": "p29",
      "companyId": "c12",
      "title": "UX Designer, Booking Flow",
      "role": "uxui",
      "level": "Mid",
      "mode": "hybrid",
      "remoteFrom": null,
      "locations": [
        {
          "city": "Lyon",
          "country": "FR",
          "region": "Europe"
        }
      ],
      "salary": null,
      "postedDaysAgo": 26,
      "postedSource": "first_seen",
      "employment": "Full-time",
      "department": null,
      "checkedHoursAgo": 2.9,
      "ats": "SmartRecruiters",
      "firstSeenDaysAgo": 26,
      "experience": null,
      "languages": null,
      "visa": null,
      "relocation": null,
      "tools": null,
      "hours": null,
      "summary": "Improve the booking flow on web and app for a travel company.",
      "focus": [
        "Travel",
        "B2C"
      ],
      "skills": [
        "Accessibility",
        "Visual design",
        "Responsive design",
        "Prototyping"
      ],
      "portfolio": "Portfolio required",
      "interview": null,
      "reportsTo": "Design Lead",
      "equity": "Equity offered",
      "applyByDays": null
    },
    {
      "id": "p30",
      "companyId": "c7",
      "title": "Senior Content Designer",
      "role": "content",
      "level": "Senior",
      "mode": "remote",
      "remoteFrom": "United Kingdom",
      "locations": [
        {
          "city": "Leeds",
          "country": "GB",
          "region": "Europe"
        }
      ],
      "salary": {
        "min": 60000,
        "max": 70000,
        "cur": "GBP",
        "per": "year"
      },
      "postedDaysAgo": 5,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": null,
      "checkedHoursAgo": 4,
      "ats": "Workday",
      "firstSeenDaysAgo": 4.5,
      "experience": {
        "min": 5,
        "max": null
      },
      "languages": null,
      "visa": "No sponsorship",
      "relocation": null,
      "tools": [
        "Lottie",
        "Notion",
        "Storybook"
      ],
      "hours": "Overlap with CET 10:00–15:00",
      "summary": "Design and write content for online banking.",
      "focus": [
        "Content",
        "Banking"
      ],
      "skills": [
        "Localisation",
        "Content strategy",
        "UX writing",
        "Tone of voice"
      ],
      "portfolio": "Portfolio or case study required",
      "interview": null,
      "reportsTo": "Head of Design",
      "equity": null,
      "applyByDays": 12
    },
    {
      "id": "p31",
      "companyId": "c1",
      "title": "Senior Product Designer, Distributed Team",
      "role": "product",
      "level": "Senior",
      "mode": "remote",
      "remoteFrom": null,
      "remoteCountries": [
        "DE",
        "FR"
      ],
      "locations": [],
      "salary": {
        "min": 75000,
        "max": 90000,
        "cur": "EUR",
        "per": "year"
      },
      "postedDaysAgo": 2,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Platform",
      "checkedHoursAgo": 1.2,
      "ats": "Greenhouse",
      "firstSeenDaysAgo": 1.8,
      "experience": {
        "min": 5,
        "max": null
      },
      "languages": [
        "English"
      ],
      "visa": "No sponsorship",
      "relocation": "Relocation support",
      "tools": [
        "Figma"
      ],
      "hours": "Overlap with CET 10:00–15:00",
      "summary": "Design distributed product experiences across Germany and France.",
      "focus": [
        "Remote",
        "B2B"
      ],
      "skills": [
        "Design systems",
        "Prototyping"
      ],
      "portfolio": null,
      "interview": null,
      "reportsTo": "Head of Design",
      "equity": "Equity offered",
      "applyByDays": 12
    },
    {
      "id": "p32",
      "companyId": "c4",
      "title": "UX Researcher, Remote Europe",
      "role": "research",
      "level": "Mid",
      "mode": "remote",
      "remoteFrom": "Europe",
      "remoteCountries": [],
      "locations": [],
      "salary": null,
      "postedDaysAgo": 3,
      "postedSource": "posted",
      "employment": "Contract",
      "department": "Research",
      "checkedHoursAgo": 1.8,
      "ats": "Lever",
      "firstSeenDaysAgo": 2.2,
      "experience": {
        "min": 3,
        "max": null
      },
      "languages": [
        "English",
        "German"
      ],
      "visa": null,
      "relocation": null,
      "tools": [
        "Dovetail",
        "Maze"
      ],
      "hours": "Within CET working hours",
      "summary": "Plan and run remote usability studies across Europe.",
      "focus": [
        "Research",
        "Remote"
      ],
      "skills": [
        "Usability testing",
        "Interviewing"
      ],
      "portfolio": null,
      "interview": "2 stages",
      "reportsTo": "Head of Research",
      "equity": null,
      "applyByDays": 10
    },
    {
      "id": "p33",
      "companyId": "c2",
      "title": "Design Systems Designer, Remote",
      "role": "systems",
      "level": "Senior",
      "mode": "remote",
      "remoteFrom": null,
      "remoteCountries": [],
      "locations": [],
      "salary": {
        "min": 650000,
        "max": 780000,
        "cur": "NOK",
        "per": "year"
      },
      "postedDaysAgo": 4,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Design Platform",
      "checkedHoursAgo": 0.6,
      "ats": "Ashby",
      "firstSeenDaysAgo": 3.6,
      "experience": {
        "min": 4,
        "max": null
      },
      "languages": [
        "English"
      ],
      "visa": null,
      "relocation": null,
      "tools": [
        "Figma",
        "Storybook"
      ],
      "hours": null,
      "summary": "Own the design system for a remote-first fintech team.",
      "focus": [
        "Design systems",
        "Fintech"
      ],
      "skills": [
        "Tokens",
        "Documentation"
      ],
      "portfolio": null,
      "interview": null,
      "reportsTo": "Design Director",
      "equity": "Equity offered",
      "applyByDays": null
    },
    {
      "id": "p34",
      "companyId": "c9",
      "title": "Content Designer, Distributed",
      "role": "content",
      "level": "Mid",
      "mode": "remote",
      "remoteFrom": null,
      "remoteCountries": [
        "DE",
        "ES",
        "FR",
        "NL"
      ],
      "locations": [],
      "salary": {
        "min": 55000,
        "max": 65000,
        "cur": "EUR",
        "per": "year"
      },
      "postedDaysAgo": 6,
      "postedSource": "posted",
      "employment": "Full-time",
      "department": "Content",
      "checkedHoursAgo": 2.1,
      "ats": "Recruitee",
      "firstSeenDaysAgo": 5.4,
      "experience": {
        "min": 3,
        "max": 5
      },
      "languages": [
        "English"
      ],
      "visa": null,
      "relocation": null,
      "tools": [
        "Notion"
      ],
      "hours": "Async with two overlap hours",
      "summary": "Write clear product content for energy customers across Europe.",
      "focus": [
        "Content",
        "Energy"
      ],
      "skills": [
        "UX writing",
        "Content strategy"
      ],
      "portfolio": "Portfolio required",
      "interview": null,
      "reportsTo": "Content Lead",
      "equity": null,
      "applyByDays": 20
    }
  ],
  "closed": {
    "id": "p99",
    "companyId": "c6",
    "title": "Senior Product Designer, Checkout",
    "role": "product",
    "level": "Senior",
    "mode": "hybrid",
    "remoteFrom": null,
    "locations": [
      {
        "city": "Gothenburg",
        "country": "SE",
        "region": "Europe"
      }
    ],
    "salary": null,
    "postedDaysAgo": 40,
    "postedSource": "posted",
    "employment": "Full-time",
    "department": "Checkout",
    "checkedHoursAgo": 3.3,
    "ats": "Teamtailor",
    "firstSeenDaysAgo": 40,
    "closedDaysAgo": 3,
    "experience": {
      "min": 5,
      "max": null
    },
    "languages": [
      "English",
      "Swedish"
    ],
    "visa": null,
    "relocation": null,
    "tools": [
      "Miro",
      "Protopie"
    ],
    "hours": null,
    "summary": "Design the checkout flow for a grocery delivery app.",
    "focus": [
      "E-commerce",
      "Mobile"
    ],
    "skills": null,
    "portfolio": null,
    "interview": null,
    "reportsTo": "Head of Design",
    "equity": "Equity offered",
    "applyByDays": null
  },
  "snapshotHoursAgo": 0.6,
  "levelGroups": [
    [
      "Individual contributor",
      [
        "Junior",
        "Mid",
        "Senior",
        "Staff",
        "Principal"
      ]
    ],
    [
      "Management",
      [
        "Manager",
        "Head",
        "Director+"
      ]
    ]
  ],
  "countryNames": {
    "DE": "Germany",
    "NO": "Norway",
    "GB": "United Kingdom",
    "NL": "Netherlands",
    "SE": "Sweden",
    "US": "United States",
    "ES": "Spain",
    "PT": "Portugal",
    "FR": "France",
    "AT": "Austria",
    "CH": "Switzerland",
    "IE": "Ireland",
    "DK": "Denmark",
    "FI": "Finland",
    "IT": "Italy",
    "NZ": "New Zealand",
    "BE": "Belgium"
  },
  "employmentTypes": [
    "Full-time",
    "Part-time",
    "Contract",
    "Internship"
  ]
};
