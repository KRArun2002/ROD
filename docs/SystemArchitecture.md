# Initial System Architecture
This file includes the initial design of the system architecture.


```mermaid
flowchart TD

%% 1. Presentation Layer
subgraph Frontend - Presentation Layer
    A[React Web App<br/>- TypeScript, MUI, Jotai, Recharts, Maps, Three.js]
end

%% 2. Application Layer
subgraph Backend - Application Layer
    B[Firebase Cloud Functions<br/>- Node.js + Express<br/>- Firestore API Calls]
end

%% 3. Processing Layer
subgraph AI Processing - Processing Layer
    C[Inference Service<br/>- Object Detection Model]
end

%% 4. Data Layer
subgraph Data Layer
    D[Cloud Storage - Video Files]
    E[Firestore - Detection Results]
end

%% Flow (Client-Server embedded)
A -->|Upload Video| B
B -->|Store Video| D
B -->|Send Frames / Request| C
C -->|Return Detection Results| B
B -->|Save Results| E
E -->|Fetch Results| A
```