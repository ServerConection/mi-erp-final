-- ============================================================
-- MÓDULO WHATSAPP — Migración ERP (idempotente)
-- Ejecutar: node src/migrations/run_whatsapp.js
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS bots (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name        VARCHAR(120) NOT NULL,
  description TEXT,
  flow_json   JSONB DEFAULT '{"nodes":[],"edges":[]}',
  is_active   BOOLEAN DEFAULT true,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lines (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name           VARCHAR(120) NOT NULL,
  phone_number   VARCHAR(30),
  status         VARCHAR(20) DEFAULT 'disconnected',
  bot_id         UUID REFERENCES bots(id) ON DELETE SET NULL,
  proxy_enabled  BOOLEAN DEFAULT false,
  proxy_config   JSONB DEFAULT '{}',
  auth_path      VARCHAR(255),
  last_connected TIMESTAMPTZ,
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  updated_at     TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lid_mappings (
  lid_number  VARCHAR(40) PRIMARY KEY,
  real_number VARCHAR(40) NOT NULL,
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contacts (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  wa_number  VARCHAR(30) NOT NULL,
  name       VARCHAR(120),
  email      VARCHAR(160),
  line_id    UUID REFERENCES lines(id) ON DELETE SET NULL,
  tags       TEXT[] DEFAULT '{}',
  metadata   JSONB DEFAULT '{}',
  is_blocked BOOLEAN DEFAULT false,
  first_seen TIMESTAMPTZ DEFAULT NOW(),
  last_seen  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(wa_number, line_id)
);
CREATE INDEX IF NOT EXISTS idx_contacts_line ON contacts(line_id);
CREATE INDEX IF NOT EXISTS idx_contacts_tags ON contacts USING GIN(tags);

CREATE TABLE IF NOT EXISTS contact_lists (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name        VARCHAR(160) NOT NULL,
  description TEXT,
  color       VARCHAR(16) DEFAULT '#22c55e',
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contact_list_items (
  id        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  list_id   UUID NOT NULL REFERENCES contact_lists(id) ON DELETE CASCADE,
  wa_number VARCHAR(30) NOT NULL,
  name      VARCHAR(120),
  variables JSONB DEFAULT '{}',
  added_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(list_id, wa_number)
);
CREATE INDEX IF NOT EXISTS idx_list_items_list ON contact_list_items(list_id);

CREATE TABLE IF NOT EXISTS templates (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name           VARCHAR(160) NOT NULL,
  category       VARCHAR(60) DEFAULT 'general',
  body           TEXT NOT NULL,
  media_url      VARCHAR(500),
  media_type     VARCHAR(20),
  media_filename VARCHAR(255),
  variables      TEXT[] DEFAULT '{}',
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  updated_at     TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS campaigns (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name             VARCHAR(160) NOT NULL,
  line_id          UUID NOT NULL REFERENCES lines(id) ON DELETE CASCADE,
  template_id      UUID REFERENCES templates(id) ON DELETE SET NULL,
  list_id          UUID REFERENCES contact_lists(id) ON DELETE SET NULL,
  body             TEXT,
  media_url        VARCHAR(500),
  media_type       VARCHAR(20),
  media_filename   VARCHAR(255),
  status           VARCHAR(20) DEFAULT 'draft',
  scheduled_at     TIMESTAMPTZ,
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  min_delay_secs   INT DEFAULT 8,
  max_delay_secs   INT DEFAULT 20,
  batch_size       INT DEFAULT 50,
  batch_pause_secs INT DEFAULT 120,
  total_recipients INT DEFAULT 0,
  sent_count       INT DEFAULT 0,
  failed_count     INT DEFAULT 0,
  delivered_count  INT DEFAULT 0,
  read_count       INT DEFAULT 0,
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  updated_at       TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_campaigns_status ON campaigns(status);
CREATE INDEX IF NOT EXISTS idx_campaigns_line   ON campaigns(line_id);

-- Horario de envío permitido (2026-08-28): días de la semana y rango de
-- horas en que la campaña puede enviar. NULL/vacío = sin restricción
-- (comportamiento igual que antes de este cambio).
-- send_days: 0=domingo, 1=lunes ... 6=sábado (igual que Date#getDay() de JS).
-- send_hour_from / send_hour_to: hora local 0-23, horario de Ecuador.
-- paused_for_schedule: true cuando el motor pausó la campaña por estar
-- fuera de esta ventana (para que el Scheduler sepa cuáles reanudar solo).
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS send_days SMALLINT[];
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS send_hour_from SMALLINT;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS send_hour_to SMALLINT;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS paused_for_schedule BOOLEAN DEFAULT false;
-- Campañas multi-línea (2026-10-29): varias líneas en ronda y regla de responsable.
-- modo_responsable: 'libre' | 'evitar' (no desde el responsable del lead) | 'mismo' (solo desde él)
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS line_ids UUID[];
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS modo_responsable VARCHAR(10) DEFAULT 'libre';
ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS line_id UUID;
-- Cierre diario y bot de campaña (2026-11-19).
-- cierre_at: hora aleatoria entre 20:00 y 20:30 (Ecuador) en que la campaña se
-- cierra y se envía el resumen. status 'abierta' = ya no envía, pero sigue
-- midiendo respuestas y su bot atiende a los contactos de la campaña.
-- bot_id: bot que responde, en las líneas de la campaña, SOLO a los números
-- que están en la campaña y solo mientras esté running/paused/abierta.
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS cierre_at TIMESTAMPTZ;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS cierre_aviso_enviado BOOLEAN DEFAULT false;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS bot_id UUID REFERENCES bots(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_campaigns_cierre ON campaigns(cierre_at) WHERE status IN ('running','paused','abierta');
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_camp_num ON campaign_recipients(campaign_id, wa_number);

CREATE TABLE IF NOT EXISTS campaign_messages (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  campaign_id  UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  label        VARCHAR(80),
  message_text TEXT,
  media_url    VARCHAR(500),
  media_type   VARCHAR(20),
  media_caption TEXT,
  sort_order   INT DEFAULT 0,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_camp_msgs_campaign ON campaign_messages(campaign_id);

CREATE TABLE IF NOT EXISTS campaign_recipients (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  campaign_id  UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  message_id   UUID REFERENCES campaign_messages(id) ON DELETE SET NULL,
  wa_number    VARCHAR(30) NOT NULL,
  name         VARCHAR(120),
  variables    JSONB DEFAULT '{}',
  status       VARCHAR(20) DEFAULT 'pending',
  wa_msg_id    VARCHAR(100),
  error        TEXT,
  sent_at      TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  read_at      TIMESTAMPTZ,
  attempts     INT DEFAULT 0,
  UNIQUE(campaign_id, wa_number)
);
CREATE INDEX IF NOT EXISTS idx_recipients_campaign ON campaign_recipients(campaign_id);
CREATE INDEX IF NOT EXISTS idx_recipients_status   ON campaign_recipients(status);

CREATE TABLE IF NOT EXISTS conversations (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  line_id         UUID NOT NULL REFERENCES lines(id) ON DELETE CASCADE,
  contact_id      UUID REFERENCES contacts(id) ON DELETE SET NULL,
  wa_number       VARCHAR(30) NOT NULL,
  bot_id          UUID REFERENCES bots(id) ON DELETE SET NULL,
  status          VARCHAR(20) DEFAULT 'active',
  current_node_id VARCHAR(100),
  context_data    JSONB DEFAULT '{}',
  unread_count    INT DEFAULT 0,
  started_at      TIMESTAMPTZ DEFAULT NOW(),
  last_msg_at     TIMESTAMPTZ DEFAULT NOW(),
  closed_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_conversations_line    ON conversations(line_id);
CREATE INDEX IF NOT EXISTS idx_conversations_status  ON conversations(status);
CREATE INDEX IF NOT EXISTS idx_conversations_lastmsg ON conversations(last_msg_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  line_id         UUID NOT NULL REFERENCES lines(id) ON DELETE CASCADE,
  wa_number       VARCHAR(30) NOT NULL,
  direction       VARCHAR(10) NOT NULL CHECK (direction IN ('in','out')),
  type            VARCHAR(20) DEFAULT 'text',
  content         TEXT,
  media_url       VARCHAR(500),
  media_mime      VARCHAR(100),
  node_id         VARCHAR(100),
  node_type       VARCHAR(50),
  wa_msg_id       VARCHAR(100),
  campaign_id     UUID REFERENCES campaigns(id) ON DELETE SET NULL,
  status          VARCHAR(20) DEFAULT 'sent',
  metadata        JSONB DEFAULT '{}',
  timestamp       TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_line         ON messages(line_id);
CREATE INDEX IF NOT EXISTS idx_messages_timestamp    ON messages(timestamp);
CREATE INDEX IF NOT EXISTS idx_messages_campaign     ON messages(campaign_id);

CREATE TABLE IF NOT EXISTS scheduled_messages (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  line_id      UUID NOT NULL REFERENCES lines(id) ON DELETE CASCADE,
  wa_number    VARCHAR(30) NOT NULL,
  body         TEXT NOT NULL,
  media_url    VARCHAR(500),
  media_type   VARCHAR(20),
  scheduled_at TIMESTAMPTZ NOT NULL,
  status       VARCHAR(20) DEFAULT 'pending',
  error        TEXT,
  sent_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_scheduled_status ON scheduled_messages(status, scheduled_at);

-- Bienvenidas programadas desde el Kanban de Backoffice. Un registro conserva
-- una sola programación reutilizable para evitar envíos duplicados.
CREATE TABLE IF NOT EXISTS welcome_notifications (
  id              BIGSERIAL PRIMARY KEY,
  registro_id     BIGINT NOT NULL UNIQUE,
  scheduled_at    TIMESTAMPTZ NOT NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'pending',
  email_sent      BOOLEAN NOT NULL DEFAULT false,
  whatsapp_sent   BOOLEAN NOT NULL DEFAULT false,
  attempts        INT NOT NULL DEFAULT 0,
  last_error      TEXT,
  created_by      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_welcome_notifications_due
  ON welcome_notifications(status, scheduled_at);

-- Triggers updated_at
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DO $$ BEGIN CREATE TRIGGER trg_bots_updated      BEFORE UPDATE ON bots          FOR EACH ROW EXECUTE FUNCTION update_updated_at(); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TRIGGER trg_lines_updated     BEFORE UPDATE ON lines         FOR EACH ROW EXECUTE FUNCTION update_updated_at(); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TRIGGER trg_lists_updated     BEFORE UPDATE ON contact_lists FOR EACH ROW EXECUTE FUNCTION update_updated_at(); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TRIGGER trg_templates_updated BEFORE UPDATE ON templates     FOR EACH ROW EXECUTE FUNCTION update_updated_at(); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TRIGGER trg_campaigns_updated BEFORE UPDATE ON campaigns     FOR EACH ROW EXECUTE FUNCTION update_updated_at(); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ═══════════════════════════════════════════════════════════════
-- Mejoras 2026-07 (aditivas — seguras de re-ejecutar)
-- ═══════════════════════════════════════════════════════════════

-- Índice compuesto: el CampaignEngine busca "siguiente pendiente" por cada mensaje
CREATE INDEX IF NOT EXISTS idx_recipients_campaign_status ON campaign_recipients(campaign_id, status);
-- Índice para resolver acks de entrega/lectura por wa_msg_id
CREATE INDEX IF NOT EXISTS idx_recipients_wa_msg ON campaign_recipients(wa_msg_id);

-- Auditoría de eventos de campaña (permite métricas por variante / A-B real)
CREATE TABLE IF NOT EXISTS campaign_events (
  id           BIGSERIAL PRIMARY KEY,
  campaign_id  UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  recipient_id UUID REFERENCES campaign_recipients(id) ON DELETE SET NULL,
  variant_id   UUID REFERENCES campaign_messages(id) ON DELETE SET NULL,
  event        VARCHAR(20) NOT NULL,  -- sent | failed | delivered | read
  wa_number    VARCHAR(30),
  detail       TEXT,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_campaign_events_campaign ON campaign_events(campaign_id, event);
CREATE INDEX IF NOT EXISTS idx_campaign_events_variant  ON campaign_events(variant_id);

-- ID de negociación (deal) de Bitrix asociado a la conversación (2026-07)
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS bitrix_deal_id VARCHAR(30);
CREATE INDEX IF NOT EXISTS idx_conversations_bitrix ON conversations(bitrix_deal_id);

-- Baja lógica de líneas (2026-07)
-- IMPORTANTE: conversations.line_id y messages.line_id son ON DELETE CASCADE.
-- Un DELETE real de una línea BORRA todo su historial de chats de forma
-- irreversible. Por eso "eliminar" una línea marca deleted_at en lugar de
-- borrar la fila: el asesor libera su cupo y puede vincular un número nuevo,
-- pero sus conversaciones anteriores siguen existiendo y visibles para él
-- (la línea conserva created_by, que es lo que da la visibilidad en el inbox).
ALTER TABLE lines ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_lines_deleted ON lines(deleted_at);

-- No leídos POR USUARIO (2026-08)
-- conversations.unread_count era un contador único y compartido: si el asesor
-- abría el chat, el supervisor perdía su aviso. Además nadie lo incrementaba,
-- así que siempre valía 0 y el globito nunca aparecía tras recargar la página.
-- Ahora cada usuario guarda su propia marca de "hasta aquí leí" y los no leídos
-- se calculan contra ella, de forma independiente para cada persona.
CREATE TABLE IF NOT EXISTS conversation_reads (
  conversation_id UUID    NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES usuarios(id)      ON DELETE CASCADE,
  last_read_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_conv_reads_user ON conversation_reads(user_id);

-- Historial de aperturas del Inbox (una fila por apertura).
CREATE TABLE IF NOT EXISTS conversation_open_events (
  id BIGSERIAL PRIMARY KEY,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_conv_open_events_user_date ON conversation_open_events(user_id, opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_conv_open_events_date ON conversation_open_events(opened_at DESC);

-- Puertos de proxy retirados / quemados (2026-08)
-- Cada puerto sticky del proveedor equivale a una IP fija. Si un número fue
-- bloqueado por WhatsApp usando cierta IP, esa IP queda marcada y NO se vuelve
-- a asignar a otro número: heredar una IP contaminada arrastra el problema al
-- número nuevo. Se registra el motivo para poder auditarlo después.
CREATE TABLE IF NOT EXISTS proxy_puertos_quemados (
  host        VARCHAR(120) NOT NULL,
  puerto      INTEGER      NOT NULL,
  line_id     UUID,
  motivo      VARCHAR(40),          -- logged_out | bloqueado_403 | manual
  quemado_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (host, puerto)
);
CREATE INDEX IF NOT EXISTS idx_proxy_quemados_host ON proxy_puertos_quemados(host);
-- Índice para que el conteo de no leídos no recorra la tabla de mensajes
CREATE INDEX IF NOT EXISTS idx_messages_conv_dir_ts
  ON messages(conversation_id, direction, timestamp DESC);
-- El Inbox obtiene el último mensaje de cada conversación. Este índice evita
-- ordenar el historial completo y permite servir contenido/dirección desde el
-- propio índice en instalaciones recientes de PostgreSQL.
CREATE INDEX IF NOT EXISTS idx_messages_conv_ts_inbox
  ON messages(conversation_id, timestamp DESC);

-- Idempotencia para eventos nuevos sin alterar, fusionar ni borrar el historial.
-- Los mensajes históricos conservan NULL y quedan fuera de la restricción.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(100);
CREATE UNIQUE INDEX IF NOT EXISTS uq_messages_line_dedupe_key
  ON messages(line_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

-- Presentación institucional por asesor (WABOT / Netlife) — 2026-09
-- Netlife exige que, al abrir una conversación NUEVA vinculada a una
-- negociación de Bitrix, se envíe automáticamente la presentación/credencial
-- del asesor dueño de la línea: primero la imagen, luego el texto libre.
-- Cada asesor administra su propia presentación; ADMINISTRADOR puede ver y
-- editar la de cualquiera.
CREATE TABLE IF NOT EXISTS wa_presentations (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id        INTEGER NOT NULL UNIQUE REFERENCES usuarios(id) ON DELETE CASCADE,
  message_text   TEXT,
  media_url      VARCHAR(500),
  media_type     VARCHAR(20),
  media_filename VARCHAR(255),
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  updated_at     TIMESTAMPTZ DEFAULT NOW()
);

-- Evita reenvíos si en el futuro se reintenta la creación de la conversación.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS presentation_sent_at TIMESTAMPTZ;

-- Plantillas predeterminadas del Inbox (2026-11-04): las cargan administración,
-- gerencia y supervisores; los asesores las usan desde el Inbox con un botón.
-- empresa: NOVONET | VELSA | SEMILLERO | VENTAENLINEA | TODAS
CREATE TABLE IF NOT EXISTS inbox_plantillas (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  empresa        VARCHAR(20)  NOT NULL DEFAULT 'TODAS',
  titulo         VARCHAR(120) NOT NULL,
  texto          TEXT,
  media_url      VARCHAR(500),
  media_type     VARCHAR(20),
  media_filename VARCHAR(255),
  orden          INT          NOT NULL DEFAULT 0,
  activo         BOOLEAN      NOT NULL DEFAULT TRUE,
  created_by     INTEGER,
  updated_by     INTEGER,
  created_at     TIMESTAMPTZ  DEFAULT NOW(),
  updated_at     TIMESTAMPTZ  DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_inbox_plantillas_empresa ON inbox_plantillas(empresa) WHERE activo;
