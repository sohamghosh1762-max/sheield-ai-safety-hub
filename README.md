<p align="center">
  <img src="src/assets/logo.png" alt="SHEield AI Logo" width="160" />
</p>

# SHEield AI

SHEield AI is a web-based personal safety platform and community intelligence ecosystem built to assist women and commuters with situational risk awareness, route evaluation, journey tracking, and emergency coordination. Rather than relying solely on reactive distress triggers, the platform combines environmental safety indicators, verified community incident reports, pre-boarding vehicle verification, and women-only discussion circles into a unified workflow.

The platform assists with safety awareness, route assessment, and emergency communications. It does not predict criminal behavior with certainty, guarantee personal safety, or replace emergency dispatch agencies (such as national police or emergency helplines). In life-threatening situations, users should immediately contact local emergency services directly.

[![CI](https://github.com/sohamghosh1762-max/sheield-ai-safety-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/sohamghosh1762-max/sheield-ai-safety-hub/actions/workflows/ci.yml)

---

## Current Implementation Status

The table below outlines the implementation state of each system module based on the repository source code:

| Module                        | Implemented Capability                                                                                                        | Current Limitation                                                                                                             |
| :---------------------------- | :---------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- |
| **Authentication & Sessions** | Email/password authentication, Firebase client integration, token verification, separate admin authentication, password reset | SMS OTP requires live Firebase phone provider configuration; demo admin ID is explicitly blocked from JWT creation             |
| **Safety Intelligence Hub**   | Real-time multi-factor scoring (lighting, transit proximity, crowd density, weather), XGBoost route-segment feature pipeline, OpenRouter AI explanations (with deterministic fallback) | XGBoost inference remains `AWAITING_DATASET` until a verified dataset is trained; missing weather/traffic feeds renormalize weights |
| **Safe Route Planning**       | Dynamic OSRM route geometry fetching, alternative route comparison, polyline segmentation, point-to-segment Haversine incident matching, evidence-based safety notifications | OSRM public demo server rate limits apply; absence of recorded incidents does not prove a route is safe |
| **Nearby Insights**           | Search radius slider (1 km to 10 km), localized incident aggregation, safety facility lookup                                  | Facilities and incidents reflect database records within the selected radius; empty results indicate no indexed records        |
| **Journey Guardian**          | Scheduled check-in intervals, departure/destination monitoring, corridor deviation alerts, simulated battery tracking         | Operates within the browser session; does not run as a persistent native background daemon when the tab is closed              |
| **Silent SOS**                | Immediate distress alert dispatch, AES-256-GCM encrypted location/audit trail, Firebase Cloud Messaging (FCM HTTP v1) push notifications with contact email/phone matching | FCM sends push notifications (not SMS) and requires registered contact accounts with Push Alerts enabled on their devices |
| **SHEI Safety Companion**     | Dedicated `/safety-companion` conversational safety assistant with multilingual distress detection, encrypted history, and user-authorized Silent SOS | Uses `GEMINI_API_KEY` / `OPENAI_API_KEY` when configured; otherwise runs deterministic SHEield Safety NLP |
| **Ride Verification**         | Client-side OCR detection and Indian vehicle plate regex parsing (`DL01AB1234`), match comparison against booking records     | Optical recognition operates in-browser via Tesseract.js heuristics; performance depends on device camera clarity and lighting |
| **Her Community**             | Women-only discussion feed, circles, direct messaging, read receipts, anonymous posting toggle, report flagging               | Photo uploads require cloud object storage credentials; private signed URLs are disabled when unconfigured                     |
| **Safety News Portal**        | Ingestion from verified RSS/Atom feeds, contextual relevance filtering, entity extraction, moderator review panel             | External API providers (NewsAPI, GNews) require optional API keys; unconfigured keys fall back to RSS feeds                    |
| **Newsletter Subscription**   | Double opt-in registration, 24-hour expiring confirmation tokens, secure one-click unsubscribe, resend rate limiting          | If no email provider (Resend/SendGrid) is configured, subscriptions record as pending without sending outbound messages        |
| **Machine Learning**          | Modular `ml/safety_intelligence/` XGBoost package (`v1.0.0` 14-feature schema), dataset validation/import workflow, Random Forest / Gradient Boosting ensemble | XGBoost route-risk inference is disabled (`AWAITING_DATASET`) until sufficient verified, labelled data is supplied and validated |
| **Mobile Simulator**          | Interactive in-browser responsive view (`/mobile`) with tab navigation and state persistence                                  | Operates as a web simulation; not an installed native binary                                                                   |

---

## Main Features

### Situational Safety Intelligence

- Calculates multi-factor safety scores (0–100 scale) based on historical municipal crime benchmarks, environmental conditions, lighting, and verified local reports.
- Automatically renormalizes weight distributions when specific external telemetry feeds are unavailable, preventing speculative or biased scoring.
- Incorporates night-time temporal risk multipliers to adjust recommendations after sunset.

### Route Analysis and Incident Corridor Matching

- Queries OSRM for driving, walking, and transit route geometries with multiple alternative corridors.
- Runs geographical point-to-segment Haversine matching against reviewed safety incidents within parameterized buffer zones (500 meters to 1,000 meters).
- Labels routes with categorical indicators such as _Safest Route_, _Well-Lit Corridor_, or _High Caution_.
- Provides transparent error handling when external routing engines are unreachable, avoiding synthetic route fabrication.

### Community Protection and Safe Haven Discovery

- Indexed database of public safety infrastructure, including 24/7 police kiosks, verified safe havens, transit hubs, and hospitals.
- Radius-based Nearby Insights component enabling users to inspect neighborhood incidents and infrastructure across 1 km to 10 km corridors.

### Emergency Response and Journey Tracking

- Single-tap Silent SOS workflow generating an encrypted audit trail with location timestamps.
- Journey Guardian check-in scheduler alerting users when designated commute windows or route bounds are exceeded.
- Pre-ride vehicle plate verification checking captured imagery against booked registration numbers.

### Curated Women-Only Discussion Circles (Her Community)

- Server-enforced community circles, discussions, and real-time chat with membership validation.
- EXIF GPS metadata stripping for all uploaded imagery before permanent persistence.
- Granular profile privacy options supporting pseudonymous posting.

### Double Opt-In Safety Newsletter

- Dedicated newsletter subscription on the homepage with client- and server-side email validation.
- Secure token generation with a 24-hour expiration window.
- Dedicated confirmation (`/newsletter/confirm`) and one-click unsubscribe (`/newsletter/unsubscribe`) endpoints.
- Rate-limiting rules preventing brute-force subscription attempts and confirmation flooding.

---

## System Architecture

The following diagram represents the architecture of SHEield AI as implemented in the repository:

```mermaid
flowchart TD
  subgraph Client["Client Tier (Web Browser)"]
    UI["React 19 SPA (TanStack Router & Query)"]
    LeafletMap["Interactive Leaflet Map (GIS Coordinates)"]
    ClientOCR["Client-Side OCR & RegEx (Vehicle Verification)"]
    ServiceWorker["Service Worker (/sw.js) & Web Push"]
  end

  subgraph Server["Application Tier (Nitro / Node.js Runtime)"]
    ServerFn["TanStack Start Server Functions"]
    AuthManager["Session & Role Guard (User & Admin JWT Separation)"]
    ScoringEngine["Safety Intelligence & Route Analysis Engine"]
    IncidentMatcher["Route Segment & Incident Corridor Matcher"]
    NewsPipeline["Safety News Ingest & Extraction Pipeline"]
    OpenRouterLayer["Optional OpenRouter Explanation Layer (Fallback)"]
    NotifyService["FCM HTTP v1 & Email Dispatch (Resend / SendGrid)"]
  end

  subgraph Data["Data Tier (Prisma ORM & Neon PostgreSQL)"]
    PrismaClient["Prisma ORM 6.19"]
    NeonPooled[("Neon PostgreSQL — Pooled Connection (DATABASE_URL)")]
    NeonDirect[("Neon PostgreSQL — Direct Connection (DIRECT_URL)")]
    CloudStorage[("Private Object Storage (Signed URLs)")]
  end

  subgraph External["External Services"]
    OSRM["OSRM Routing Engine"]
    Nominatim["OpenStreetMap Nominatim Geocoding"]
    WeatherAPI["Open-Meteo / OpenWeather APIs"]
    Firebase["Firebase Auth & Cloud Messaging (HTTP v1)"]
    OpenRouterAPI["OpenRouter API (openrouter.ai)"]
    NewsFeeds["Verified Publisher RSS / Atom Feeds"]
  end

  subgraph ML["Machine Learning Tier (Python 3.11+)"]
    PythonCLI["ml/scripts/predict_route.py & train_model.py"]
    XGBoostEngine["XGBoost Route-Segment Risk Engine (v1.0.0 Schema)"]
    SklearnModels["Scikit-Learn / Pandas / NumPy / Joblib"]
  end

  UI -->|HTTP / JSON RPC| ServerFn
  LeafletMap <--> UI
  ClientOCR <--> UI
  ServiceWorker <--> UI

  ServerFn --> AuthManager
  ServerFn --> ScoringEngine
  ServerFn --> IncidentMatcher
  ServerFn --> NewsPipeline
  ServerFn --> OpenRouterLayer
  ServerFn --> NotifyService

  AuthManager --> PrismaClient
  ScoringEngine --> PrismaClient
  IncidentMatcher --> PrismaClient
  NewsPipeline --> PrismaClient
  PrismaClient -->|App Queries| NeonPooled
  PrismaClient -.->|Prisma Migrations| NeonDirect

  ServerFn -->|Private Signed URLs| CloudStorage
  IncidentMatcher -->|Route Queries| OSRM
  ScoringEngine -->|Geocoding| Nominatim
  ScoringEngine -->|Weather| WeatherAPI
  AuthManager -->|Verify ID Tokens| Firebase
  NotifyService -->|Push Alerts| Firebase
  OpenRouterLayer -.->|Optional AI Summary| OpenRouterAPI
  NewsPipeline -->|Ingest| NewsFeeds

  ScoringEngine -->|Subprocess JSON| PythonCLI
  PythonCLI --> XGBoostEngine
  XGBoostEngine --> SklearnModels
```

---

## Route Intelligence Flow

This diagram illustrates how a user request progresses from endpoint selection to comparative route scoring and map presentation:

```mermaid
flowchart TD
  Start["User Input (Start Location & Destination)"] --> Geocode["Geocoding & Coordinate Validation (Nominatim)"]
  Geocode --> RouteGen["Route Generation & Alternatives (OSRM)"]
  RouteGen --> Segment["Divide Routes into Geographical Segments"]
  Segment --> Retrieve["Incident Retrieval (Verified SafetyIncident & NewsIncident)"]
  Retrieve --> Match["Geospatial Matching (Point-to-Segment Corridor)"]
  Match --> Features["Feature Engineering (14 Leak-Free Segment Features)"]
  Features --> ModelCheck{"XGBoost Model Validated?"}
  ModelCheck -->|Yes| XGBInfer["Run XGBoost Route-Segment Inference"]
  ModelCheck -->|No| Fallback["Fallback: Verified Incidents & Contextual Indicators"]
  XGBInfer --> Compare["Compare Routes & Evaluate Trade-Offs"]
  Fallback --> Compare
  Compare --> Notify["Generate Evidence-Based Safety Notifications"]
  Notify --> Explain["Optional OpenRouter Explanation (Deterministic Fallback)"]
  Explain --> MapDisplay["Interactive Leaflet Map & Route Comparison Cards"]
```

> **Safety Notice**: An absence of mapped incident records along a specific corridor indicates only that no matching incidents are present in the current database. It does not establish that the area is free from hazards.

---

## Technology Stack

### Frontend Application

- **Framework**: React 19 (`19.2.x`)
- **Routing & Server Architecture**: TanStack Start (`1.168.x`) with TanStack Router (`1.170.x`)
- **State & Server Cache**: TanStack Query (`5.101.x`)
- **Styling**: Tailwind CSS 4 (`@tailwindcss/vite 4.2.x`)
- **Component Primitives**: Radix UI
- **Mapping**: Leaflet (`1.9.x`) with React Leaflet (`5.0.x`) and CARTO basemaps
- **Motion & Visuals**: Framer Motion / Motion for React (`12.38.x`)
- **Icons & Notifications**: Lucide React (`0.475.x`), Sonner (`2.0.x`)

### Backend Runtime & Database

- **Runtime Environment**: Nitro server runtime on Node.js 22+ (supported `>=22.12.0`)
- **Database**: Neon PostgreSQL (pooled `DATABASE_URL` for application queries + direct `DIRECT_URL` for Prisma migrations)
- **ORM & Migrations**: Prisma ORM 6.19 (`@prisma/client`, `prisma`) with `directUrl = env("DIRECT_URL")`
- **Validation**: Zod 3.24 (`zod`)
- **Security & Cryptography**: Native Node.js `crypto` (AES-256-GCM via `ENCRYPTION_SECRET`, HMAC-SHA256), `jose` (JWT)

### Machine Learning & Analytics Subsystem

- **Runtime**: Python 3.11+
- **Libraries**: XGBoost 2.1+, Scikit-Learn 1.6, Pandas 2.2, NumPy 2.2, Joblib 1.4
- **Route Risk Package**: `ml/safety_intelligence/` (`v1.0.0` 14-feature schema, dataset validator, trainer, evaluator, predictor)
- **Online Inference**: Node.js subprocess invocation (`ml/scripts/predict_route.py` / `backend/ml/predict.py`) with automatic deterministic fallback when untrained (`AWAITING_DATASET`)
- **Optional AI Explanation**: OpenRouter (`https://openrouter.ai/api/v1/chat/completions`, configurable `OPENROUTER_MODEL`) with deterministic backend fallback

### External Service Providers

- **Routing**: Open Source Routing Machine (OSRM)
- **Geocoding**: OpenStreetMap Nominatim (default), LocationIQ (supported alternative)
- **Atmospheric Data**: Open-Meteo, OpenWeatherMap
- **Cloud Storage & Auth**: Firebase Web Client SDK, Firebase Admin SDK, Google Cloud Storage
- **Email Delivery**: Resend API, SendGrid API

---

## Datasets and Machine Learning

The table below documents the datasets, benchmarks, and machine learning components present in the repository:

| Dataset / Source                   | Purpose                                                        | Provenance / Location                                                          | Status                                      | Limitations                                                                                                                |
| :--------------------------------- | :------------------------------------------------------------- | :----------------------------------------------------------------------------- | :------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------- |
| `ncrb_urban_safety_benchmark.csv`  | Administrative crime baseline for metropolitan centers         | `backend/data/datasets/crime_records/` (NCRB Crime in India 2021-2022 reports) | Empirical baseline ($N=15$ rows, 10 cities) | Limited longitudinal count ($N=15$, 5 paired district-years); insufficient for complex multi-parameter regression training |
| `contextual_commute_incidents.csv` | Initial ensemble model training and feature baseline           | `backend/data/datasets/historical_safety/` (Generated via `dataset_loader.py`) | Synthetic benchmark (1,200 rows)            | Synthetic distributions; does not represent ground-truth real-world incident observations                                  |
| `master_ml_features.csv`           | Feature matrix for pipeline validation                         | `backend/data/processed/`                                                      | Processed artifact                          | Derived from synthetic foundational commute incidents                                                                      |
| News Annotation Dataset            | Evaluation split for news classification and entity extraction | `backend/data/news_annotations.json`, `news_relevance_dataset.json`            | Evaluation split                            | Gold test split is limited in size; uncalibrated baseline                                                                  |
| Vehicle Number-Plate Images        | Vehicle registration verification training                     | Stored externally; excluded from repository Git history                        | External reference                          | In-browser regex and OCR heuristic matching; raw image weights are not committed to Git                                    |

### Model Architecture and Audit Status

1. **Safety Risk Ensemble Model (`safety_risk_model.joblib`)**:
   - **Algorithm**: `VotingClassifier` combining `RandomForestClassifier` and `GradientBoostingClassifier`.
   - **Training Origin**: 1,200 synthetic commute incident rows (960 train / 240 test split, 14 engineered features).
   - **Synthetic Evaluation Metrics**: Accuracy: 83.75%, Weighted Precision: 83.08%, Weighted Recall: 83.75%, Weighted F1: 83.12%, 5-fold cross-validation F1 mean: 84.88% (std: 0.0357).
   - **Scope Notice**: Metrics reflect synthetic validation scenarios and must not be interpreted as real-world crime prediction accuracy.

2. **XGBoost Pipeline Governance (`xgboost_audit_report.json`)**:
   - **Task**: District-Level Annual Violent Crime Rate Regression.
   - **Production Status**: **`MODEL_INFERENCE_DISABLED`**.
   - **Audit Finding**: Longitudinal observations from official NCRB data totaled only $N=5$ paired district-years across consecutive reporting periods, falling well below the minimum governance threshold of 100 records required to prevent overfitting. Production safety scoring falls back strictly to the verified deterministic rule-based index.

3. **News Classifier (`news_relevance_model.joblib`)**:
   - **Algorithm**: TF-IDF vectorizer paired with a linear classification baseline for safety bulletin relevance filtering.
   - **Current State**: Uncalibrated baseline; operational news filtering relies primarily on rule-based multilingual keyword heuristics.

4. **Vehicle License Plate Recognition**:
   - Operates in-browser using Tesseract.js optical character recognition and regex pattern extraction against standard Indian registration plate formats.
   - Large raw image datasets and heavy model checkpoints are not stored in Git history.

---

## Local Setup

### Prerequisites

- **Node.js**: Version 22.12.0 or higher
- **npm**: Version 11 or higher
- **Python**: Version 3.11 or higher (optional; required only if running local Python ML inference)
- **PostgreSQL**: Local instance or remote database URL

### Installation Steps

1. **Clone the repository**:

   ```bash
   git clone https://github.com/sohamghosh1762-max/sheield-ai-safety-hub.git
   cd sheield-ai-safety-hub
   ```

2. **Install Node.js dependencies**:

   ```bash
   npm ci
   ```

3. **Configure Python virtual environment (Optional for local ML)**:

   ```bash
   python -m venv .venv
   source .venv/bin/activate
   pip install --upgrade pip
   pip install -r backend/ml/requirements.txt
   ```

4. **Configure environment variables**:

   ```bash
   cp .env.example .env
   ```

   Edit `.env` with your PostgreSQL database credentials and a 32-character `JWT_SECRET`.

5. **Generate Prisma Client**:

   ```bash
   npx prisma generate
   ```

6. **Apply database schema (Non-destructive)**:

   ```bash
   npx prisma migrate deploy
   ```

   _For an isolated local development database without existing migrations, run:_

   ```bash
   npx prisma db push
   ```

7. **Start the development server**:
   ```bash
   npm run dev
   ```
   The application will be accessible at `http://localhost:3000`.

---

## Environment Configuration

The following table lists all environment variables referenced across the codebase:

| Variable                            | Purpose                                                                           | Required / Optional | Scope           |
| :---------------------------------- | :-------------------------------------------------------------------------------- | :------------------ | :-------------- |
| `DATABASE_URL`                      | Neon PostgreSQL pooled connection string (application queries)                    | Required            | Server          |
| `DIRECT_URL`                        | Neon PostgreSQL direct connection string (Prisma migrations)                      | Required            | Server          |
| `JWT_SECRET`                        | Secret key for signing and verifying user and admin session tokens (min 32 chars) | Required            | Server          |
| `ENCRYPTION_SECRET`                 | 32-character AES-GCM encryption key for sensitive database columns                | Required            | Server          |
| `PYTHON_BIN` / `PYTHON_PATH`        | Path to Python interpreter for subprocess inference                               | Optional            | Server          |
| `VITE_FIREBASE_API_KEY`             | Firebase Web Client API key                                                       | Optional            | Client (Public) |
| `VITE_FIREBASE_AUTH_DOMAIN`         | Firebase Web Client authentication domain                                         | Optional            | Client (Public) |
| `VITE_FIREBASE_PROJECT_ID`          | Firebase project identifier                                                       | Optional            | Client (Public) |
| `VITE_FIREBASE_STORAGE_BUCKET`      | Firebase storage bucket name                                                      | Optional            | Client (Public) |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase cloud messaging sender identifier                                        | Optional            | Client (Public) |
| `VITE_FIREBASE_APP_ID`              | Firebase web application identifier                                               | Optional            | Client (Public) |
| `VITE_FIREBASE_MEASUREMENT_ID`      | Google Analytics measurement identifier                                           | Optional            | Client (Public) |
| `VITE_FIREBASE_VAPID_KEY`           | Web Push VAPID public key for FCM device token registration                       | Optional            | Client (Public) |
| `FIREBASE_PROJECT_ID`               | Server-side Firebase Admin project identifier                                     | Optional            | Server          |
| `FIREBASE_CLIENT_EMAIL`             | Firebase service account client email                                             | Optional            | Server          |
| `FIREBASE_PRIVATE_KEY`              | Firebase service account private key                                              | Optional            | Server          |
| `FIREBASE_SERVICE_ACCOUNT_KEY`      | Raw JSON or Base64 string of service account key                                  | Optional            | Server          |
| `OPENWEATHER_API_KEY`               | API key for live atmospheric observations                                         | Optional            | Server          |
| `OPENROUTER_API_KEY`                | OpenRouter API key for optional natural-language route explanations               | Optional            | Server          |
| `OPENROUTER_MODEL`                  | Configurable OpenRouter model (e.g. `openrouter/free`)                            | Optional            | Server          |
| `OPENROUTER_SITE_URL`               | Site URL header sent to OpenRouter (`HTTP-Referer`)                               | Optional            | Server          |
| `OPENROUTER_SITE_NAME`              | Site name header sent to OpenRouter (`X-Title`)                                   | Optional            | Server          |
| `NEWS_API_KEY`                      | NewsAPI.org key for national safety bulletins                                     | Optional            | Server          |
| `GNEWS_API_KEY`                     | GNews.io key for regional safety articles                                         | Optional            | Server          |
| `VITE_CARTO_BASEMAP_API_KEY`        | CARTO basemap tile access key                                                     | Optional            | Client (Public) |
| `GEOCODING_PROVIDER`                | Geocoding service (`nominatim`, `locationiq`, or `custom`)                        | Optional            | Server          |
| `GEOCODING_API_KEY`                 | API key for commercial geocoding providers                                        | Optional            | Server          |
| `GEOCODING_ENDPOINT`                | Custom geocoding endpoint URL override                                            | Optional            | Server          |
| `RESEND_API_KEY`                    | Resend API key for double opt-in email delivery                                   | Optional            | Server          |
| `SENDGRID_API_KEY`                  | SendGrid API key for double opt-in email delivery                                 | Optional            | Server          |
| `EMAIL_FROM`                        | Verified sender address for newsletter dispatches                                 | Optional            | Server          |
| `APP_BASE_URL`                      | Application base URL used in email confirmation links                             | Optional            | Server          |

> **Security Note**: Variables prefixed with `VITE_` are embedded into client JavaScript bundles and are publicly inspectable. Never store private database passwords, encryption keys, or administrative credentials in `VITE_` variables.

---

## Development and Validation

The project provides npm scripts for code quality, testing, and production builds:

| Command               | Action                                                                      |
| :-------------------- | :-------------------------------------------------------------------------- |
| `npm run dev`         | Starts the local Vite development server with hot module replacement        |
| `npm run build`       | Compiles the client bundle and generates the Nitro server production output |
| `npm run preview`     | Serves the production build locally for verification                        |
| `npm run lint`        | Runs ESLint across the codebase                                             |
| `npm test`            | Runs the automated test suite (`node scripts/run-tests.mjs`)                |
| `npx tsc --noEmit`    | Performs TypeScript static type checking                                    |
| `npx prisma generate` | Regenerates the Prisma Client matching `prisma/schema.prisma`               |

---

## Deployment

### Server Architecture and Nitro Runtime

SHEield AI compiles into a full-stack Nitro Node.js server bundle located in `.output/server/`. It can be hosted directly on Node.js 22+ servers (Linux/Windows VPS, PaaS, or managed cloud VMs).

### Runtime Considerations

- **Python Subprocess Execution**: Online machine learning inference via `predict.py` executes as a child process. Host environments with Node.js 22+ and Python 3.11+ (`.venv` with `requirements.txt`) support this workflow directly. Minimalist edge runtimes that disallow child processes automatically use the built-in calibrated rule-based fallback.
- **Database Migrations**: In production environments, apply migrations using `npx prisma migrate deploy` prior to starting the server. Do not use `npx prisma db push --force-reset` in production as it destroys existing data.
- **Media Storage**: Cloud object storage requires server credentials (`FIREBASE_SERVICE_ACCOUNT_KEY` or `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY`). When absent, the application gracefully disables photo uploads and informs the user rather than failing silently.

---

## Security and Privacy

- **Session Separation**: User authentication (`sheield_session`) and administrator authentication (`sheield_admin_session`) use separate, isolated cookies. Administrator session claims are not accepted by standard user endpoints, and vice versa.
- **Role-Based Access Control**: Server functions enforce `USER`, `MODERATOR`, and `ADMIN` permission checks on all mutation handlers.
- **Server-Side Request Forgery (SSRF) Protection**: External URL fetchers validate requested domains and IP addresses against an SSRF guard, blocking loopback addresses (`127.0.0.1`, `localhost`), cloud metadata endpoints (`169.254.169.254`), private RFC1918 networks (`10.0.0.0/8`, `192.168.0.0/16`, `172.16.0.0/12`), and non-HTTP protocols.
- **Media Access Privacy**: Uploaded community images are stored in private cloud buckets and accessed exclusively through short-lived signed URLs (15-minute expiration). EXIF GPS metadata is stripped prior to storage.
- **Envelope Encryption**: Sensitive profile attributes and emergency SOS audit trails use AES-256-GCM authenticated encryption.
- **Responsible Disclosure**: To report a security vulnerability, contact `privacy@sheield.ai`. Do not publish credentials, private keys, or reproduction exploits on public forums.

---

## NCRB 2024 Historical Crime Intelligence & ML Pipeline

### Dataset Overview & Quality Governance

- **Source**: National Crime Records Bureau (NCRB) Crime in India 2024 (`ncrb_2024.csv` — West Bengal, 25,623 records across 39 reporting units and 7 dataset families: Crime Against Women, Crime Against Children, IPC Crimes, Juvenile IPC Crimes, SLL Crimes, Juvenile SLL Crimes, and Missing Persons).
- **Data Quality Classification**: `20,904` `VALIDATED` records and `4,719` `REQUIRES_REVIEW` records; `0` duplicate hashes, `0` invalid numerics, `19,599` zero-count rows preserved honestly as reported `0`, and `25,623` missing `district_lgd_code` values preserved as `null` (never fabricated).
- **District-Level Integrity**: NCRB 2024 statistics are persisted in `NcrbCrimeStatistic` and `HistoricalCrimeRecord` strictly as district-level historical context—never converted into street-level incident pins or used alone as route-level supervised training labels.
- **Import Commands**:
  ```bash
  .venv/bin/python ml/scripts/ingest_ncrb.py --csv ml/datasets/ncrb_2024.csv
  node --env-file=.env scripts/ingest-ncrb-2024.mjs
  ```

### Diagram A — Data Ingestion Architecture

```mermaid
flowchart LR
  CSV["NCRB CSV (ncrb_2024.csv)"] --> Val["Schema, Numeric & Duplicate Validation (ncrb_ingestion.py)"]
  Val --> Norm["District & Category Normalization (Zero & Null Preservation)"]
  Norm --> PG[("Neon PostgreSQL (NcrbCrimeStatistic & HistoricalCrimeRecord)")]
  PG --> HCI["Historical Crime Intelligence Dashboard"]
```

### Diagram B — Multi-Layer Safety Intelligence Architecture

```mermaid
flowchart LR
  NCRB["Layer A: NCRB District Historical Statistics"] --> Engine["Safety Intelligence Engine"]
  Geo["Layer B: Verified Geolocated Incidents (SafetyIncident & NewsIncident)"] --> Engine
  Env["Layer C: Environmental Context (Weather, Transit, Safe Havens)"] --> Engine
  Engine --> Route["Route Analysis & Comparison (OSRM + Haversine)"]
  Route --> Dash["Safety Intelligence Dashboard & Notifications"]
```

### Diagram C — ML Training, Leakage Prevention & Deployment Gate

```mermaid
flowchart TD
  DS["Validated Labelled Route Dataset"] --> FE["Leak-Free Feature Engineering (v1.0.0)"]
  FE --> Split["Chronological & Geographic Split + Leakage Checks"]
  Split --> Train["4-Model Comparison (LogReg, RF, GradBoost, XGBoost)"]
  Train --> Val["Validation & Hyperparameter Tuning (Train/Val Only)"]
  Val --> Test["Independent Test Evaluation (F1, PR-AUC, Confusion Matrix, Brier)"]
  Test --> Gate{"Production Gate Passed + Human Approval?"}
  Gate -->|Yes| Prod["Approved Production XGBoost Inference"]
  Gate -->|No / AWAITING_DATASET| Fallback["Deterministic Scoring & Verified Incident Fallback"]
```

---

## Known Limitations and Roadmap

### Current Limitations

- **Vehicle License Plate Recognition**: Relies on client-side Tesseract.js optical recognition and regular expressions. Glare, extreme angles, or non-standard fonts can affect recognition accuracy.
- **Emergency Notifications**: External SMS and phone dispatch require third-party gateway credentials; without an active provider, alerts are recorded to the database audit trail and displayed in-app.
- **Machine Learning Scope**: The modular XGBoost route-risk engine (`ml/safety_intelligence/`) is held in `AWAITING_DATASET` state until a verified, labelled safety dataset is imported and trained. Route analysis operates via verified incident matching and deterministic contextual scoring.
- **Background Tracking**: The web application cannot maintain continuous location tracking when the browser tab is terminated or backgrounded by mobile OS power management.

### Roadmap

- Expand verified empirical NCRB dataset coverage across multi-year municipal compendiums (2018–2024) to satisfy ML governance criteria.
- Integrate Web Push Notifications and WebRTC emergency audio streaming for active journeys.

---

## Screenshots

The repository includes visual brand assets and mockups:

| Asset             | Path                          | Description                     |
| :---------------- | :---------------------------- | :------------------------------ |
| **Project Logo**  | `src/assets/logo.png`         | Official SHEield AI brand mark  |
| **Mobile Mockup** | `src/assets/phone-mockup.png` | Mobile view presentation mockup |

To add screenshots of running application views, capture PNG files from your local environment and place them in `docs/images/` using relative markdown links:

```markdown
![Dashboard View](docs/images/dashboard-preview.png)
```

---

## Contributing, Credits, and License

### Contributing

This repository is connected to Lovable. Contributors must avoid rewriting published Git history (rebasing, squashing pushed commits, or force-pushing), as this disrupts synchronization. All commits should maintain a working build state.

### License

No licence file is currently provided. All rights are reserved by the repository owners unless explicitly stated otherwise.
