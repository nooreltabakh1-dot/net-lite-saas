import { createFileRoute } from '@tanstack/react-router';
import { AssistantSettings } from '@/components/assistant/settings';
export const Route=createFileRoute('/_authenticated/assistant/settings')({head:()=>({meta:[{title:'إعدادات Gemini | NET LITE'},{name:'description',content:'إعداد مفتاح Gemini وموديل المساعد في NET LITE.'},{property:'og:title',content:'إعدادات Gemini | NET LITE'},{property:'og:description',content:'إعداد مفتاح Gemini وموديل المساعد في NET LITE.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'}]}),component:AssistantSettings});
