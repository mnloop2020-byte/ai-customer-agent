# AI Customer Agent

AI-powered SaaS platform for customer conversations, lead qualification, and sales workflow automation.

The platform helps businesses turn inbound customer messages into structured leads through AI-driven qualification, scoring, routing, follow-ups, and human handoff workflows.

---

## ✨ Features

* AI customer chat assistant
* Lead qualification & scoring
* CRM-style conversations and inbox
* Human takeover & escalation
* Knowledge base integration
* Company profile & service configuration
* Automated follow-ups
* Public customer-facing chat page
* Dashboard for leads and conversations
* Groq / Gemini AI provider support

---

## 🧠 How It Works

```text
Customer Message
        ↓
Intent Detection
        ↓
Lead Qualification
        ↓
Lead Scoring
        ↓
AI Response Generation
        ↓
Inbox / Human Handoff
        ↓
Follow-up & Sales Workflow
```

---

## 🛠️ Tech Stack

* Next.js 15
* React 19
* TypeScript
* Prisma ORM
* PostgreSQL
* Zod
* Groq API
* Google Gemini

---

## 🚀 Getting Started

Install dependencies:

```bash
npm install
```

Start development server:

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

---

## ⚙️ Useful Commands

```bash
npm run lint
npm run build

npm run db:generate
npm run db:migrate
npm run db:push
npm run db:studio

npm run db:up
npm run db:down
```

---

## 📁 Important Files

```text
src/domain/agent.ts
AI qualification and workflow logic

src/lib/agent/runtime.ts
Live AI chat runtime

src/lib/ai/provider.ts
Groq/Gemini integration layer

src/app/api/public/chat/[companySlug]
Public customer chat API

src/app/inbox
Internal inbox and human handoff UI

prisma/schema.prisma
Database schema
```

---

## 📌 Current Focus

This project is currently focused on:

* AI sales workflows
* Lead management
* Customer qualification
* Inbox operations
* Follow-up automation
* Public AI customer experience

---

## 🔮 Roadmap

* WhatsApp integration
* Advanced automation flows
* AI workflow unification
* Analytics & reporting
* Subscription & billing
* Multi-channel integrations

---

## 📄 License

Private project / internal development.
