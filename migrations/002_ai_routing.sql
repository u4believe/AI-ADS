-- Model routing (Qwen through OpenRouter, Claude Opus 5.5 as escalation): mark the requests that ran on the escalation model.
ALTER TABLE ai_requests ADD COLUMN escalated BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX ai_requests_model ON ai_requests (model, created_at);
