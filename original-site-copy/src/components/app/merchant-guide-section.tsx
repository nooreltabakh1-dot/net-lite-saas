import {
  Archive,
  Bell,
  Bot,
  CalendarCheck,
  CalendarClock,
  CreditCard,
  FileText,
  LayoutDashboard,
  MessageCircle,
  Network,
  Search,
  Settings,
  Smartphone,
  Tags,
  Users,
  Wallet,
  Bug,
} from "lucide-react";
import { Card } from "@/components/app/common";

const guideItems = [
  {
    title: "الرئيسية",
    description: "ملخص سريع لنشاطك، وأعداد العملاء والخطوط ومواعيد التجديد والتنبيهات المهمة.",
    icon: LayoutDashboard,
  },
  {
    title: "العملاء",
    description: "إضافة العملاء وتحديث بياناتهم، ومتابعة اشتراكاتهم وخطوطهم وفواتيرهم وحالتهم.",
    icon: Users,
  },
  {
    title: "الحجوزات والتفعيل",
    description: "متابعة العملاء المحجوزين، وتجهيز بياناتهم وإتمام تفعيل الخطوط.",
    icon: CalendarCheck,
  },
  {
    title: "التجديدات",
    description: "متابعة دورات التجديد ومواعيدها، ومراجعة الفواتير المرتبطة بكل فترة.",
    icon: CalendarClock,
  },
  {
    title: "المديونيات",
    description: "عرض الفواتير غير المسددة والمتأخرة، ومتابعة طلبات الدفع وتسجيل السداد.",
    icon: Wallet,
  },
  {
    title: "خطوط العائلة",
    description: "تنظيم أرقام مجموعات العائلة ومتابعة الخطوط والأعضاء المرتبطين بكل مجموعة.",
    icon: Network,
  },
  {
    title: "البحث المتقدم",
    description: "البحث عن العملاء والخطوط باستخدام الاسم أو الأرقام، مع تصفية النتائج حسب البيانات والحالة.",
    icon: Search,
  },
  {
    title: "الأرشيف",
    description: "الاحتفاظ بالعملاء المؤرشفين مؤقتًا، مع إمكانية استعادتهم أو حذفهم نهائيًا قبل انتهاء مدة الاحتفاظ.",
    icon: Archive,
  },
  {
    title: "الباقات والأسعار",
    description: "إضافة الباقات وتعديل أسعارها وسعاتها وإدارة الباقات المتاحة لنشاطك.",
    icon: Tags,
  },
  {
    title: "اشتراك المنصة",
    description: "معرفة حالة اشتراك نت لايت، وطلب التجديد أو زيادة سعة العملاء وإرسال إثبات الدفع.",
    icon: CreditCard,
  },
  {
    title: "المساعد الذكي",
    description: "استخدام المساعد للحصول على مساعدة مرتبطة بإدارة النشاط، وفق المزايا المتاحة لحسابك.",
    icon: Bot,
  },
  {
    title: "الإبلاغ عن مشكلة",
    description: "إرسال بلاغ لفريق نت لايت مع وصف المشكلة وتحديد مكان ظهورها داخل الموقع.",
    icon: Bug,
  },
  {
    title: "الإعدادات",
    description: "إدارة بيانات النشاط وقوالب الرسائل وإعدادات واتساب والإشعارات وتثبيت التطبيق وأمان الحساب.",
    icon: Settings,
  },
  {
    title: "إشعارات الموبايل",
    description: "تفعيل إشعارات الهاتف واختيار أنواع التنبيهات التي تريد استقبالها.",
    icon: Bell,
  },
  {
    title: "تثبيت التطبيق",
    description: "إضافة نت لايت إلى الشاشة الرئيسية لفتحه بسهولة مثل التطبيقات المثبتة على الهاتف.",
    icon: Smartphone,
  },
  {
    title: "الفواتير",
    description: "مراجعة فواتير العملاء وتفاصيل مبالغها وفترات استحقاقها من ملفات العملاء وقسم المديونيات.",
    icon: FileText,
  },
  {
    title: "واتساب",
    description: "ربط رقم نشاطك وإدارة قوالب رسائل الدفع والحجز وتأكيد الاستلام من إعدادات النشاط.",
    icon: MessageCircle,
  },
];

export function MerchantGuideSection() {
  return (
    <Card className="space-y-4">
      <div className="space-y-1">
        <h3 className="text-base font-bold">دليل استخدام نت لايت</h3>
        <p className="text-sm text-muted-foreground">
          نظرة سريعة على أقسام حسابك ووظيفة كل قسم. افتح القسم المناسب من القائمة الرئيسية للوصول إلى أدواته.
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {guideItems.map(({ title, description, icon: Icon }) => (
          <div key={title} className="flex min-w-0 items-start gap-3 rounded-xl border p-3">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
              <Icon className="size-4" />
            </span>
            <div className="min-w-0 space-y-1">
              <h4 className="text-sm font-semibold">{title}</h4>
              <p className="text-xs leading-6 text-muted-foreground">{description}</p>
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        قد تختلف بعض الأدوات المتاحة حسب حالة اشتراك النشاط والصلاحيات المفعّلة.
      </p>
    </Card>
  );
}
