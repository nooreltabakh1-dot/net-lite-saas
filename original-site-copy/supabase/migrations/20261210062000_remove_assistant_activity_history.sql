-- Remove assistant activity history and clear all completed historical activity.
-- Pending or running operations remain temporarily available until they are resolved.
DELETE FROM public.assistant_actions
WHERE state IN ('completed','failed','cancelled')
   OR kind LIKE 'tool:%';

DROP TABLE IF EXISTS public.platform_assistant_logs;
