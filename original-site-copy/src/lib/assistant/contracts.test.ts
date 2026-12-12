import { describe,it,expect } from 'vitest';
import { operationKinds,requiresConfirmation,canSendRecipient,deduplicateRecipients,operationSchema,recordSchema,explicitDecision,chatInputSchema,missingCustomerCreationFields } from './contracts';
describe('assistant authorization rules',()=>{
  it.each(operationKinds)('requires confirmation for %s',kind=>expect(requiresConfirmation(kind)).toBe(true));
  it('requires one batch approval before WhatsApp sends',()=>{expect(requiresConfirmation('send_whatsapp')).toBe(true);expect(canSendRecipient('pending','pending')).toBe(false);expect(canSendRecipient('confirmed','pending')).toBe(true);});
  it.each(['sending','accepted','unknown','failed'])('never automatically resends a %s recipient',state=>expect(canSendRecipient('running',state)).toBe(false));
  it('deduplicates destinations within the confirmed batch',()=>expect(deduplicateRecipients([{phone:'201112722809',name:'A'},{phone:'201112722809',name:'B'},{phone:'201000000001',name:'C'}])).toEqual([{phone:'201112722809',name:'A'},{phone:'201000000001',name:'C'}]));
  it('accepts explicit Egyptian confirmation only',()=>{expect(explicitDecision('أيوه')).toBe(true);expect(explicitDecision('لا')).toBe(false);expect(explicitDecision('تمام، بس غيّر الرسالة الأول')).toBe(null);});
  it('does not expose arbitrary SQL, roles, or credential tables',()=>{for(const entity of ['user_roles','allowed_emails','assistant_settings','auth.users'])expect(recordSchema.safeParse({entity}).success).toBe(false);expect(operationSchema.safeParse({kind:'update_customer',sql:'DROP TABLE customers'}).success).toBe(false);});
  it('requires package, activation, family and renewal details for AI customer creation',()=>{
    const base={kind:'create_customer' as const,name:'اختبار',package_id:'c083c9da-13d3-4afd-962f-d6b7f8a52ee2',activation_number:'01012345678',family_number:'01234567890',renewal_day:1 as const};
    expect(missingCustomerCreationFields(operationSchema.parse({kind:'create_customer',name:'اختبار'}))).toEqual(['package_id','activation_number','family_number','renewal_day']);
    expect(operationSchema.safeParse({...base,renewal_day:12}).success).toBe(false);
    expect(missingCustomerCreationFields(operationSchema.parse(base))).toEqual([]);
    expect(operationSchema.safeParse({...base,line_number:'01111111111'}).success).toBe(false);
  });
  it('rejects negative financial values',()=>expect(operationSchema.safeParse({kind:'create_invoice',amount:-10}).success).toBe(false));
  it('does not offer or accept invoice payment reversal',()=>{expect(operationKinds).not.toContain('mark_unpaid');expect(operationSchema.safeParse({kind:'mark_unpaid',id:'c083c9da-13d3-4afd-962f-d6b7f8a52ee2'}).success).toBe(false);});
  it('retains complete prior tool context in the request',()=>{const contents=[{role:'user',parts:[{text:'المديونين'}]},{role:'model',parts:[{functionCall:{name:'find_customers',args:{audience:'unpaid'}},thoughtSignature:'context-signature'}]},{role:'user',parts:[{functionResponse:{name:'find_customers',response:{customer_ids:['real-customer-id']}}}]},{role:'model',parts:[{text:'القائمة'}]},{role:'user',parts:[{text:'ابعت لهم'}]}];const parsed=chatInputSchema.parse({threadId:'c083c9da-13d3-4afd-962f-d6b7f8a52ee2',contents});expect(parsed.contents).toHaveLength(5);expect(parsed.contents[2]?.parts[0]?.functionResponse?.response['customer_ids']).toEqual(['real-customer-id']);expect(parsed.contents[1]?.parts[0]?.thoughtSignature).toBe('context-signature');});
});
