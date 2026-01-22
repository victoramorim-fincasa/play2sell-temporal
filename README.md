# SalesOS Temporal Workers

Workers Temporal para distribuição de leads no SalesOS.

> **Status:** ✅ Rodando em produção no Railway (staging)

| Ambiente | Status | Plataforma |
|----------|--------|------------|
| Staging | ✅ Ativo | Railway |
| Production | 🔜 Pendente | - |

## Pré-requisitos

1. **Conta Temporal Cloud**: https://cloud.temporal.io
2. **Node.js 18+**
3. **Credenciais Supabase** (Service Role Key)

## Setup

1. Copiar `.env.example` para `.env`:
```bash
cp .env.example .env
```

2. Preencher as variáveis:
```bash
# Temporal Cloud (usar endpoint REGIONAL para API Key auth!)
TEMPORAL_ADDRESS=us-east-1.aws.api.temporal.io:7233
TEMPORAL_NAMESPACE=salesos-staging.h9dht
TEMPORAL_API_KEY=your-api-key
TEMPORAL_TASK_QUEUE=salesos-lead-distribution

# Supabase
SUPABASE_URL=https://cjfpupdsotlqzojqrlhn.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
```

> ⚠️ **IMPORTANTE**: Para API Key auth, use o endpoint REGIONAL (`us-east-1.aws.api.temporal.io`), não o endpoint do namespace!

3. Instalar dependências:
```bash
npm install
```

4. Iniciar worker:
```bash
npm run worker
```

## Estrutura

```
temporal-workers/
├── src/
│   ├── activities/
│   │   └── lead-distribution.ts  # Activities que chamam RPCs Supabase
│   ├── workflows/
│   │   └── lead-distribution.ts  # Workflow de distribuição
│   ├── client.ts                 # Cliente para iniciar workflows
│   └── worker.ts                 # Worker que executa workflows
├── package.json
├── tsconfig.json
└── .env.example
```

## Workflow: Lead Distribution

O workflow `leadDistributionWorkflow` distribui leads através de 3 filas:

1. **Fila 1**: Corretores presenciais (prioridade)
2. **Fila 2**: Home office
3. **Fila 3**: Afiliados

### Fluxo

```
Lead criado
    ↓
Para cada fila (1, 2, 3):
    ↓
    Para cada corretor elegível:
        ↓
        Criar oferta (5 min timeout)
        ↓
        Aguardar aceite ou timeout
        ↓
        Se aceito → FIM (sucesso)
        Se timeout → Próximo corretor
    ↓
    Se fila esgotada → Próxima fila
    ↓
Todas filas esgotadas
    ↓
Escalar para líder
    ↓
Se líder não encontrado → Dead letter
```

### Signals

- `acceptOffer(userId)`: Corretor aceita a oferta
- `cancelDistribution`: Cancela distribuição

## RPCs Supabase

O worker chama estas RPCs (criadas via migration):

| RPC | Descrição |
|-----|-----------|
| `salesos_temporal_get_eligible_agents` | Busca corretores elegíveis |
| `salesos_temporal_create_offer` | Cria oferta com timeout |
| `salesos_temporal_accept_offer` | Aceita oferta (anti-duplicidade) |
| `salesos_temporal_expire_offer` | Expira oferta após timeout |
| `salesos_temporal_escalate_to_leader` | Escala para líder |
| `salesos_temporal_mark_dead_letter` | Marca como dead letter |
| `salesos_temporal_increment_retry` | Incrementa retry count |

## Edge Functions

| Função | Endpoint | Descrição |
|--------|----------|-----------|
| `start-lead-distribution` | POST /functions/v1/start-lead-distribution | Inicia workflow |
| `accept-lead-offer` | POST /functions/v1/accept-lead-offer | Aceita oferta |

### Exemplo: Iniciar distribuição

```bash
curl -X POST \
  'https://cjfpupdsotlqzojqrlhn.supabase.co/functions/v1/start-lead-distribution' \
  -H 'Authorization: Bearer YOUR_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"opportunity_id": "uuid-here", "tenant_id": "uuid-here"}'
```

### Exemplo: Aceitar oferta

```bash
curl -X POST \
  'https://cjfpupdsotlqzojqrlhn.supabase.co/functions/v1/accept-lead-offer' \
  -H 'Authorization: Bearer YOUR_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"opportunity_id": "uuid-here"}'
```

## Deploy

### Worker (Railway) ✅ Em uso

O worker está deployado no Railway. Para gerenciar:

```bash
# Instalar Railway CLI
brew install railway

# Login e linkar projeto
railway login
cd temporal-workers
railway link  # Selecione: salesos-staging > SalesOS-Backend

# Ver logs
railway logs

# Deploy manual
railway up

# Redeploy
railway redeploy
```

#### Configuração Railway

| Item | Valor |
|------|-------|
| Root Directory | `temporal-workers` |
| Builder | Dockerfile |
| Branch | staging |

> ⚠️ **IMPORTANTE**: O Dockerfile usa `node:20-slim` (não Alpine) porque o Temporal SDK requer glibc.

### Edge Functions

```bash
./scripts/deploy-functions.sh start-lead-distribution
./scripts/deploy-functions.sh accept-lead-offer
```

## Observabilidade

- **Temporal Cloud**: https://cloud.temporal.io - Visualizar workflows
- **Railway Logs**: `railway logs` - Logs do worker
- **Supabase Logs**: Dashboard > Logs > Edge Functions
- **Eventos**: Todas operações emitem eventos via `salesos_emit_event`

## Documentação

- [DEPLOY.md](./DEPLOY.md) - Guia completo de deploy
- [TEMPORAL_STATUS.md](../docs/TEMPORAL_STATUS.md) - Status da integração
