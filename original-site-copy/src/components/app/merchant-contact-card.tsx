/**
 * The merchant's name and WhatsApp number, at the top of Account & security.
 *
 * The number is the one the platform contacts this merchant on, so saving it
 * changes the destination of every later message with no other copy to update.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, Field, Loading } from "@/components/app/common";
import { getMerchantContact, saveMerchantContact } from "@/lib/merchant-contact.functions";
import { isValidEgyptMobile, normalizeEgyptMobile } from "@/lib/merchant-contact";

export function MerchantContactCard() {
  const queryClient = useQueryClient();
  const loadFn = useServerFn(getMerchantContact);
  const saveFn = useServerFn(saveMerchantContact);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  const contact = useQuery({ queryKey: ["merchant-contact"], queryFn: () => loadFn(), staleTime: 60_000 });

  useEffect(() => {
    if (loaded || contact.data === undefined) return;
    setName(contact.data.name ?? "");
    setPhone(contact.data.phone ?? "");
    setLoaded(true);
  }, [contact.data, loaded]);

  const save = useMutation({
    mutationFn: () => saveFn({ data: { name, phone } }),
    onSuccess: async (result) => {
      setName(result.name);
      setPhone(result.phone);
      setError("");
      toast.success("تم حفظ بياناتك");
      await queryClient.invalidateQueries({ queryKey: ["merchant-contact"] });
    },
    onError: (saveError) => {
      const message = saveError instanceof Error ? saveError.message : "تعذر حفظ البيانات";
      setError(message);
      toast.error(message);
    },
  });

  if (contact.isLoading) return <Loading label="جارٍ تحميل بياناتك..." />;

  const phoneLooksWrong = phone.trim().length > 0 && !isValidEgyptMobile(phone);

  return (
    <Card className="space-y-3">
      <div className="space-y-1">
        <h2 className="text-lg font-bold">اسمك ورقم الواتساب</h2>
        <p className="text-xs text-muted-foreground">
          الرقم ده هو اللي المنصة بتبعتك عليه رسائل الواتساب، وأي تعديل هنا بيسري على الرسائل الجاية.
        </p>
      </div>
      <Field label="الاسم" info="الاسم اللي بيظهر في رسائل المنصة لك.">
        <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
      </Field>
      <Field label="رقم الواتساب" info="رقم موبايل مصري، ويتحفظ بصيغة 01xxxxxxxxx.">
        <Input
          inputMode="tel"
          dir="ltr"
          className="text-start"
          value={phone}
          placeholder="01xxxxxxxxx"
          onChange={(event) => setPhone(event.target.value)}
          onBlur={() => setPhone((current) => normalizeEgyptMobile(current))}
        />
        {phoneLooksWrong && <span className="block text-xs text-destructive">اكتب رقم موبايل مصري صحيح، مثل 01012345678.</span>}
      </Field>
      {!!error && <p className="rounded-lg bg-destructive/10 p-2 text-xs text-destructive">{error}</p>}
      <Button
        type="button"
        className="w-full sm:w-auto"
        disabled={save.isPending || !name.trim() || !phone.trim() || phoneLooksWrong}
        onClick={() => save.mutate()}
      >
        {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} حفظ البيانات
      </Button>
    </Card>
  );
}
