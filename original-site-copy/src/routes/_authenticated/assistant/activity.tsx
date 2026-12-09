import { createFileRoute } from '@tanstack/react-router';
import { AssistantActivity } from '@/components/assistant/activity';
export const Route=createFileRoute('/_authenticated/assistant/activity')({head:()=>({meta:[{title:'نشاط المساعد | NET LITE'},{name:'description',content:'سجل طلبات المساعد وعملياته ونتائجها داخل NET LITE.'},{property:'og:title',content:'نشاط المساعد | NET LITE'},{property:'og:description',content:'سجل طلبات المساعد وعملياته ونتائجها داخل NET LITE.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'}]}),component:AssistantActivity});
