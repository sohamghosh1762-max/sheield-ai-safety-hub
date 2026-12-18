# SHEI – AI Safety Companion

**Route**: `/safety-companion` (`src/routes/safety-companion.tsx`)  
**Server Module**: `src/lib/shei-companion.server.ts`

## Overview

SHEI is SHEield AI's authenticated conversational personal safety assistant, accessible directly from the **Chat with SHEI** action cards on the Dashboard and Profile sidebars.

## Core Capabilities

- **Welcome & Suggested Prompts**: Displays a calm welcome screen with 6 quick-start safety prompts (*"I feel unsafe right now."*, *"Someone is following me."*, *"I need help finding a safe route."*, *"I am experiencing harassment."*, *"I need emergency assistance."*, *"I want to discuss something privately."*).
- **Emergency-Intent & Multilingual Detection**: Uses `detectSheiSafetyIntent()` (combining `incident-nlp.server.ts` with English, Hindi, and Bengali distress triggers) to surface immediate priority guidance, India emergency `112` access, Safe Route Planner navigation, Emergency Contacts, and a user-authorized **Silent SOS** confirmation modal (never auto-triggering SOS without explicit confirmation).
- **AI Provider Integration**: Uses `GEMINI_API_KEY` or `OPENAI_API_KEY` when configured on the server, and falls back immediately to SHEield AI's contextual Safety NLP engine (`buildContextualSafetyReply`) so emergency guidance is never delayed.
- **Privacy & Persistence**: Conversations (`SheiConversation`) and AES-256-GCM encrypted messages (`SheiMessage`) are strictly scoped to the authenticated user and can be deleted at any time from the sidebar.
