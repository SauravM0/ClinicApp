import { randomUUID } from 'node:crypto';

export type WhatsAppLanguage = 'en' | 'hi' | 'mr';
export type WhatsAppTemplateBase = 'opd_rx' | 'appointment_reminder';

const TEMPLATES: Record<WhatsAppLanguage, Record<WhatsAppTemplateBase, { name: string; category: 'UTILITY'; copy: string }>> = {
  en: {
    opd_rx: { name: 'opd_rx_en', category: 'UTILITY', copy: '{{1}}: Your visit record ({{2}}) is ready. Open your secure portal link to view: {{3}}' },
    appointment_reminder: { name: 'appointment_reminder_en', category: 'UTILITY', copy: '{{1}}: Reminder for your appointment with {{2}} on {{3}} at {{4}}. Check in / details: {{5}}' },
  },
  hi: {
    opd_rx: { name: 'opd_rx_hi', category: 'UTILITY', copy: '{{1}}: आपकी विज़िट का रिकॉर्ड ({{2}}) तैयार है। देखने के लिए सुरक्षित पोर्टल लिंक खोलें: {{3}}' },
    appointment_reminder: { name: 'appointment_reminder_hi', category: 'UTILITY', copy: '{{1}}: {{2}} के साथ {{3}} को {{4}} बजे आपकी अपॉइंटमेंट की याद दिलाई जा रही है। विवरण: {{5}}' },
  },
  mr: {
    opd_rx: { name: 'opd_rx_mr', category: 'UTILITY', copy: '{{1}}: तुमच्या भेटीची नोंद ({{2}}) तयार आहे. पाहण्यासाठी सुरक्षित पोर्टल लिंक उघडा: {{3}}' },
    appointment_reminder: { name: 'appointment_reminder_mr', category: 'UTILITY', copy: '{{1}}: {{2}} यांच्यासोबत {{3}} रोजी {{4}} वाजताच्या भेटीची आठवण. तपशील: {{5}}' },
  },
};

export interface WhatsAppMessage {
  id: string;
  tenantId: string;
  branchId: string;
  patientId: string;
  template: WhatsAppTemplateBase;
  language: WhatsAppLanguage;
  payload: Record<string, unknown>;
}

export function whatsappTemplate(language: WhatsAppLanguage, template: WhatsAppTemplateBase = 'opd_rx') {
  return { ...TEMPLATES[language][template], language, template };
}

export async function sendWhatsApp(message: WhatsAppMessage) {
  const template = whatsappTemplate(message.language, message.template);
  return {
    provider: 'sandbox-waba',
    providerMessageId: `wa_${randomUUID()}`,
    category: template.category,
    template: template.name,
    language: message.language,
    payload: message.payload,
  };
}
