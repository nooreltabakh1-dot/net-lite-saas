import { useState } from "react";
import { BookOpen, Copyright, ShieldCheck } from "lucide-react";
import { MerchantGuideSection } from "@/components/app/merchant-guide-section";
import { Card } from "@/components/app/common";

type MerchantLegalSectionProps = { version: string };

const lastUpdated = "12 ديسمبر 2026";

function LegalArticle({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-t pt-4 first:border-t-0 first:pt-0">
      <h3 className="font-bold">{title}</h3>
      <div className="space-y-2 text-sm leading-7 text-muted-foreground">{children}</div>
    </section>
  );
}

export function MerchantLegalSection({ version }: MerchantLegalSectionProps) {
  const [activeTab, setActiveTab] = useState<"legal" | "guide">("legal");

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="flex items-center gap-2 text-lg font-bold">
          <ShieldCheck className="size-5" /> الشروط والأحكام ودليل الاستخدام
        </div>
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-muted p-1" role="tablist" aria-label="محتوى معلومات المنصة">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "legal"}
            onClick={() => setActiveTab("legal")}
            className={`min-h-10 rounded-lg px-2 text-sm font-semibold transition-colors ${activeTab === "legal" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
          >
            الشروط والأحكام
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "guide"}
            onClick={() => setActiveTab("guide")}
            className={`min-h-10 rounded-lg px-2 text-sm font-semibold transition-colors ${activeTab === "guide" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
          >
            دليل الاستخدام
          </button>
        </div>
      </Card>
      {activeTab === "guide" ? <MerchantGuideSection /> : (
    <Card className="space-y-5">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-lg font-bold"><ShieldCheck className="size-5" /> الشروط والخصوصية وحقوق المنصة</div>
        <p className="text-xs text-muted-foreground">صاحب الحقوق: Net Lite – نت لايت</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>رقم الإصدار: <b dir="ltr">{version}</b></span>
          <span>آخر تحديث: {lastUpdated}</span>
        </div>
      </div>

      <LegalArticle title="1. الشروط والأحكام">
        <p>باستخدامك منصة Net Lite فإنك توافق على استخدام الخدمات لإدارة نشاطك وبياناته بصورة قانونية ومسؤولة. يجب تقديم بيانات صحيحة، والمحافظة على سرية كلمة المرور ووسائل الدخول، وعدم إتاحة الحساب لغير المصرح لهم.</p>
        <p>يُحظر استخدام المنصة في الاحتيال أو انتهاك حقوق الآخرين أو إرسال رسائل غير مرغوب فيها أو محاولة الوصول إلى حسابات أو بيانات لا تخصك. ويظل التاجر مسؤولًا عن صحة البيانات التي يدخلها وعن الأنشطة التي تتم من خلال حسابه.</p>
        <p>قد تُجرى تحديثات أو صيانة أو تغييرات على الخدمات لتحسينها أو الحفاظ على أمنها. ولا يعني ذلك ضمان توافر الخدمة دون انقطاع أو خلوها من الأخطاء في جميع الأوقات. سنسعى إلى التعامل مع الأعطال والمشكلات بصورة مناسبة.</p>
        <p>تحتفظ Net Lite بحق اتخاذ الإجراءات اللازمة عند إساءة الاستخدام أو مخالفة هذه الشروط، مع مراعاة الالتزامات القانونية وحقوق المستخدمين.</p>
      </LegalArticle>

      <LegalArticle title="2. الخصوصية وحماية بيانات التاجر والعملاء">
        <p>قد تتضمن بيانات نشاطك أسماء العملاء وأرقام الهواتف وبيانات الاشتراكات والفواتير والمدفوعات والملاحظات وسجلات الاستخدام. هذه البيانات تخص نشاطك أو أصحابها، ولا تنتقل ملكيتها إلى Net Lite لمجرد إدخالها أو تخزينها عبر المنصة.</p>
        <p>تُستخدم البيانات بالقدر اللازم لتشغيل وظائف المنصة، وعرضها داخل حساب النشاط، وتقديم الدعم، والحفاظ على أمن الخدمة، وتنفيذ ما يطلبه التاجر من عمليات. ولا يجوز لتاجر آخر الاطلاع على بيانات عملائك أو سجلات نشاطك من خلال حسابه.</p>
        <p>يجب على التاجر قصر صلاحيات الدخول على الأشخاص المصرح لهم، وعدم مشاركة كلمات المرور أو رموز التحقق، والتحقق من صحة أرقام العملاء قبل التواصل معهم. كما يجب عليه الحصول على الموافقات القانونية اللازمة من عملائه قبل جمع بياناتهم أو استخدامها أو التواصل معهم.</p>
        <p>تُتخذ إجراءات فنية وتنظيمية مناسبة لحماية المعلومات، لكن لا يمكن ضمان أمان مطلق لأي خدمة متصلة بالإنترنت. وقد تتم معالجة بعض البيانات لدى مزودي الاستضافة أو الخدمات التقنية اللازمة لتشغيل المنصة، وفقًا لطبيعة الخدمة والتزامات هؤلاء المزودين.</p>
        <p>تخضع مدة الاحتفاظ بالبيانات وإمكانية حذفها لطبيعة الخدمة والالتزامات التشغيلية والقانونية. حذف الحساب أو طلب حذف البيانات قد يؤدي إلى إزالة بيانات النشاط وفق آلية الحذف المعتمدة، لذلك احتفظ بنسخة احتياطية قبل طلب الحذف.</p>
      </LegalArticle>

      <LegalArticle title="3. سياسة ربط واستخدام واتساب">
        <p>ربط واتساب يتم بمبادرة التاجر وباستخدام الرقم الذي يختاره لنشاطه. التاجر مسؤول عن امتلاك الحق في استخدام الرقم وعن حماية هاتفه وحسابه ورمز الربط والأجهزة المرتبطة به.</p>
        <p>يتم ربط واتساب وإدارة الاتصال وإرسال الرسائل من خلال منصة نت لايت. وقد تتم معالجة البيانات بالقدر اللازم لتشغيل الخدمة عبر الأنظمة التقنية المستخدمة لتقديمها، مع اتخاذ التدابير المناسبة لحماية بيانات النشاط.</p>
        <p>لا تُعرض بيانات واتساب أو أرقام العملاء الخاصة بنشاطك على حسابات التجار الآخرين. ويجب عدم استخدام الخدمة لإرسال رسائل مخالفة للقانون أو رسائل مزعجة أو مراسلة أشخاص دون أساس أو موافقة لازمة، كما يجب الالتزام بشروط وسياسات واتساب.</p>
        <p>التاجر مسؤول عن محتوى الرسائل والقوالب، وصحة أرقام المستلمين، ووجود موافقة مناسبة للتواصل معهم، وعن إيقاف التواصل عند طلب العميل ذلك. وقد يتوقف الإرسال أو يتأخر بسبب اتصال الإنترنت أو قيود واتساب أو أسباب تقنية خارجة عن سيطرة المنصة.</p>
        <p>يمكنك فصل رقم واتساب من إعدادات النشاط. فصل الربط يمنع استخدام الاتصال من خلال المنصة بعد اكتمال الفصل، وقد لا يؤدي ذلك بالضرورة إلى حذف البيانات التي يلزم الاحتفاظ بها لأغراض تشغيلية أو قانونية.</p>
      </LegalArticle>

      <LegalArticle title="4. حقوق الملكية الفكرية">
        <p>اسم Net Lite – نت لايت وعناصر الهوية البصرية والواجهات والتصميمات والنصوص والبرمجيات والكود المصدري وقواعد تنظيم المنصة، بالقدر الذي تملكه المنصة أو تملك حق استخدامه، محمية بموجب حقوق الملكية الفكرية والقوانين المعمول بها.</p>
        <p>لا يجوز نسخ أو إعادة بيع أو توزيع أو تعديل أجزاء المنصة أو استغلال علامتها أو محتواها دون إذن كتابي من صاحب الحق، باستثناء ما يسمح به القانون أو الترخيص المعمول به.</p>
        <p>تظل بيانات التاجر وعملائه ومحتواهم الذي يضيفونه ملكًا لأصحابه أو خاضعًا لحقوقهم، ولا تمنح هذه الشروط المنصة ملكية تلك البيانات. ويمنح التاجر المنصة الإذن المحدود اللازم تقنيًا لمعالجة هذه البيانات وتقديم الخدمات التي طلبها.</p>
      </LegalArticle>

      <div className="rounded-lg bg-muted/60 p-3 text-xs leading-6 text-muted-foreground">
        <p className="flex items-center gap-2 font-semibold text-foreground"><BookOpen className="size-4" /> ملاحظة مهمة</p>
        <p>هذه صياغة توضيحية داخل التطبيق وليست بديلًا عن مراجعة قانونية متخصصة. قد يتم تحديث الشروط عند تغيير الخدمات أو المتطلبات القانونية، وسيظهر رقم الإصدار وتاريخ آخر تحديث هنا.</p>
        <p className="flex items-center gap-2 pt-1"><Copyright className="size-3.5" /> جميع الحقوق محفوظة لـ Net Lite – نت لايت.</p>
      </div>
    </Card>
      )}
    </div>
  );
}
