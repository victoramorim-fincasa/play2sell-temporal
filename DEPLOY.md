# Deploy do Temporal Worker - SalesOS

> Guia completo para deploy do worker de distribuição de leads.

> **Status:** ✅ Worker rodando em produção no Railway (staging)

---

## Pré-requisitos

### 1. Temporal Cloud

1. Crie uma conta em https://cloud.temporal.io
2. Crie um namespace (ex: `salesos-staging`, `salesos-production`)
3. Obtenha as credenciais:
   - **Address**: Use o **REGIONAL endpoint** para API Key auth:
     - `us-east-1.aws.api.temporal.io:7233` (US East)
     - `us-west-2.aws.api.temporal.io:7233` (US West)
   - **Namespace**: `<namespace>.<account>` (ex: `salesos-staging.h9dht`)
   - **API Key**: Gere em Settings > API Keys

> ⚠️ **IMPORTANTE**: Para autenticação via API Key, use o endpoint REGIONAL, não o endpoint do namespace!

### 2. Supabase

- URL do projeto: `https://<project-ref>.supabase.co`
- Service Role Key: Dashboard > Settings > API > `service_role` (secret)

---

## Variáveis de Ambiente

```bash
# Temporal Cloud (usar endpoint REGIONAL para API Key auth!)
TEMPORAL_ADDRESS=us-east-1.aws.api.temporal.io:7233
TEMPORAL_NAMESPACE=salesos-staging.h9dht
TEMPORAL_API_KEY=<api-key>
TEMPORAL_TASK_QUEUE=salesos-lead-distribution

# Supabase
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>

# Worker Config (opcional)
WORKER_MAX_CONCURRENT_ACTIVITIES=10
WORKER_MAX_CONCURRENT_WORKFLOWS=100
```

---

## Opções de Deploy

### Opção 1: Railway (Recomendado) ✅ EM USO

Railway é a opção mais simples para deploy de workers Node.js.

#### Configuração Atual (Staging)

| Item | Valor |
|------|-------|
| Projeto | `salesos-staging` |
| Service | `SalesOS-Backend` |
| Root Directory | `temporal-workers` |
| Builder | `Dockerfile` |
| Branch | `staging` |

#### Passo a Passo

1. **Conecte o repositório**
   ```
   https://railway.app/new
   → GitHub → Play2sellSA/SalesOS-Backend
   → Select branch: staging
   ```

2. **Configure o Root Directory**
   ```
   Settings > Root Directory: temporal-workers
   ```

3. **Configure o Builder**
   ```
   Settings > Builder: Dockerfile
   Settings > Dockerfile Path: Dockerfile
   ```

4. **Adicione as variáveis de ambiente**
   ```
   Variables > Add Variables
   (adicione todas as variáveis acima)
   ```

5. **Deploy**
   ```
   Railway faz deploy automático ao detectar as configs
   ```

#### Railway CLI

```bash
# Instalar CLI
brew install railway

# Login
railway login

# Linkar projeto (na pasta temporal-workers)
cd temporal-workers
railway link

# Deploy manual
railway up

# Ver logs
railway logs

# Redeploy
railway redeploy
```

#### Dockerfile (OBRIGATÓRIO)

> ⚠️ **IMPORTANTE**: Usar `node:20-slim`, NÃO `node:20-alpine`!
> O Temporal SDK tem bindings nativos que requerem glibc (Alpine usa musl).

```dockerfile
# Build stage - usando slim (Debian) para compatibilidade com Temporal SDK
FROM node:20-slim AS builder

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Production stage - DEVE usar imagem com glibc para Temporal
FROM node:20-slim AS runner

# Instalar certificados SSL para conexão com Temporal Cloud
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./

ENV NODE_ENV=production
CMD ["node", "dist/worker.js"]
```

#### Erros Comuns no Railway

| Erro | Causa | Solução |
|------|-------|---------|
| `ERR_DLOPEN_FAILED` | Alpine não tem glibc | Usar `node:20-slim` |
| `NativeCertsNotFound` | Sem certificados SSL | Instalar `ca-certificates` |
| `MODULE_NOT_FOUND dist/worker.js` | TypeScript não compilou | Usar Dockerfile (não Railpack) |

---

### Opção 2: Fly.io

#### 1. Instalar CLI
```bash
brew install flyctl
fly auth login
```

#### 2. Criar `fly.toml`
```toml
app = "salesos-temporal-worker"
primary_region = "gru"  # São Paulo

[build]
  dockerfile = "Dockerfile"

[env]
  NODE_ENV = "production"
  TEMPORAL_TASK_QUEUE = "salesos-lead-distribution"

[[services]]
  internal_port = 8080
  protocol = "tcp"

  [services.concurrency]
    type = "connections"
    hard_limit = 25
    soft_limit = 20

[processes]
  worker = "node dist/worker.js"
```

#### 3. Usar o Dockerfile do projeto

> ⚠️ O Dockerfile já está configurado corretamente com `node:20-slim` e `ca-certificates`.

#### 4. Deploy
```bash
fly launch
fly secrets set TEMPORAL_ADDRESS=xxx TEMPORAL_NAMESPACE=xxx ...
fly deploy
```

---

### Opção 3: Google Cloud Run

#### 1. Usar o Dockerfile do projeto

> ⚠️ O Dockerfile já está configurado corretamente com `node:20-slim` e `ca-certificates`.

#### 2. Build e Push
```bash
# Configurar projeto
gcloud config set project <project-id>

# Build
gcloud builds submit --tag gcr.io/<project-id>/salesos-temporal-worker

# Deploy
gcloud run deploy salesos-temporal-worker \
  --image gcr.io/<project-id>/salesos-temporal-worker \
  --region southamerica-east1 \
  --platform managed \
  --allow-unauthenticated \
  --min-instances 1 \
  --max-instances 3 \
  --set-env-vars "TEMPORAL_ADDRESS=xxx,TEMPORAL_NAMESPACE=xxx,..."
```

**Nota:** Cloud Run precisa de `--min-instances 1` para manter o worker sempre rodando.

---

### Opção 4: Kubernetes

#### Deployment
```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: temporal-worker
  namespace: salesos
spec:
  replicas: 2
  selector:
    matchLabels:
      app: temporal-worker
  template:
    metadata:
      labels:
        app: temporal-worker
    spec:
      containers:
      - name: worker
        image: gcr.io/<project>/salesos-temporal-worker:latest
        envFrom:
        - secretRef:
            name: temporal-worker-secrets
        resources:
          requests:
            memory: "256Mi"
            cpu: "100m"
          limits:
            memory: "512Mi"
            cpu: "500m"
        livenessProbe:
          exec:
            command: ["node", "-e", "process.exit(0)"]
          initialDelaySeconds: 30
          periodSeconds: 10
        readinessProbe:
          exec:
            command: ["node", "-e", "process.exit(0)"]
          initialDelaySeconds: 5
          periodSeconds: 5
```

#### Secret
```yaml
apiVersion: v1
kind: Secret
metadata:
  name: temporal-worker-secrets
  namespace: salesos
type: Opaque
stringData:
  TEMPORAL_ADDRESS: "<namespace>.tmprl.cloud:7233"
  TEMPORAL_NAMESPACE: "salesos-production"
  TEMPORAL_API_KEY: "<api-key>"
  TEMPORAL_TASK_QUEUE: "salesos-lead-distribution"
  SUPABASE_URL: "https://<ref>.supabase.co"
  SUPABASE_SERVICE_ROLE_KEY: "<key>"
```

---

## Monitoramento

### Temporal Cloud Dashboard

- **URL**: https://cloud.temporal.io
- **Métricas disponíveis**:
  - Workflows em execução
  - Taxa de sucesso/falha
  - Latência de atividades
  - Tamanho da fila

### Health Check

O worker não expõe HTTP por padrão. Para health checks:

```typescript
// Adicionar em worker.ts se necessário
import http from 'http';

http.createServer((req, res) => {
  res.writeHead(200);
  res.end('OK');
}).listen(8080);
```

### Logs

```bash
# Railway
railway logs

# Fly.io
fly logs

# Cloud Run
gcloud run services logs read salesos-temporal-worker

# Kubernetes
kubectl logs -f deployment/temporal-worker -n salesos
```

---

## Scaling

### Horizontal Scaling

O Temporal suporta múltiplos workers no mesmo task queue:

```yaml
# Kubernetes
spec:
  replicas: 3  # 3 workers processando em paralelo
```

```bash
# Railway
# Escalar via Dashboard ou CLI
railway service scale --replicas 3
```

### Vertical Scaling

Ajustar concorrência por worker:

```bash
# Mais atividades simultâneas por worker
WORKER_MAX_CONCURRENT_ACTIVITIES=20
WORKER_MAX_CONCURRENT_WORKFLOWS=200
```

---

## Troubleshooting

### Erro: `ERR_DLOPEN_FAILED` ou `ld-linux-x86-64.so.2`

**Causa:** Usando Alpine Linux que não tem glibc (Temporal SDK precisa).

**Solução:** Usar `node:20-slim` no Dockerfile, não `node:20-alpine`.

### Erro: `NativeCertsNotFound`

**Causa:** Imagem Docker sem certificados SSL instalados.

**Solução:** Adicionar no Dockerfile:
```dockerfile
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
```

### Erro: `MODULE_NOT_FOUND dist/worker.js`

**Causa:** TypeScript não foi compilado (Railpack não executa `npm run build`).

**Solução:** Usar builder Dockerfile no Railway, não Railpack.

### Worker não conecta

```bash
# Verificar conectividade (usar endpoint REGIONAL!)
curl -v https://us-east-1.aws.api.temporal.io:7233

# Verificar credenciais
echo $TEMPORAL_API_KEY | head -c 20

# Ver logs no Railway
railway logs
```

### Workflows não executam

1. Verificar se task queue está correta
2. Verificar namespace no Temporal Cloud Dashboard
3. Checar logs: `railway logs`

### Alta latência

1. Verificar região do worker vs Temporal Cloud
2. Aumentar `maxConcurrentActivityTaskExecutions`
3. Considerar mais replicas

---

## Configuração das Edge Functions

Após deploy do worker, configure as Edge Functions no Supabase:

```bash
# Dashboard > Project Settings > Edge Functions > Secrets

TEMPORAL_ADDRESS=<namespace>.tmprl.cloud:7233
TEMPORAL_NAMESPACE=salesos-staging
TEMPORAL_API_KEY=<api-key>
TEMPORAL_TASK_QUEUE=salesos-lead-distribution
```

---

## Checklist de Deploy

### Staging ✅ Completo

- [x] Temporal Cloud namespace criado (`salesos-staging.h9dht`)
- [x] API Key gerada
- [x] Worker deployed no Railway com todas as env vars
- [x] Worker conectando (verificar logs: `railway logs`)
- [x] Edge Functions configuradas com secrets
- [x] Teste end-to-end realizado (workflow completo)

### Production 🔜 Pendente

- [ ] Temporal Cloud namespace criado (`salesos-production`)
- [ ] API Key gerada
- [ ] Worker deployed no Railway
- [ ] Edge Functions configuradas
- [ ] Teste end-to-end realizado

---

## Referências

- [Temporal Cloud Docs](https://docs.temporal.io/cloud)
- [Temporal TypeScript SDK](https://docs.temporal.io/develop/typescript)
- [Railway Docs](https://docs.railway.app)
- [Fly.io Docs](https://fly.io/docs)
- [Cloud Run Docs](https://cloud.google.com/run/docs)
