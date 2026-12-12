// The language of the editor controls is independent of the dictionary.
const labels = {
  "Spelling suggestions": [
    "Sugerencias ortográficas",
    "Suggeriments ortogràfics",
    "Yazım önerileri",
    "اقتراحات إملائية"
  ],
  "No spelling suggestions": [
    "No hay sugerencias ortográficas",
    "No hi ha suggeriments ortogràfics",
    "Yazım önerisi yok",
    "لا توجد اقتراحات إملائية"
  ],
  "Ignore once": ["Omitir una vez", "Omet una vegada", "Bir kez yoksay", "تجاهل مرة واحدة"],
  "Add to project dictionary": [
    "Añadir al diccionario del proyecto",
    "Afegeix al diccionari del projecte",
    "Proje sözlüğüne ekle",
    "إضافة إلى قاموس المشروع"
  ],
  "Add to personal dictionary": [
    "Añadir al diccionario personal",
    "Afegeix al diccionari personal",
    "Kişisel sözlüğe ekle",
    "إضافة إلى القاموس الشخصي"
  ],
  Copy: ["Copiar", "Copia", "Kopyala", "نسخ"],
  Paste: ["Pegar", "Enganxa", "Yapıştır", "لصق"],
  "Use the keyboard shortcut to paste.": [
    "Usa el atajo de teclado para pegar.",
    "Fes servir la drecera de teclat per enganxar.",
    "Yapıştırmak için klavye kısayolunu kullanın.",
    "استخدم اختصار لوحة المفاتيح للصق."
  ],
  "Use the keyboard shortcut to copy.": [
    "Usa el atajo de teclado para copiar.",
    "Fes servir la drecera de teclat per copiar.",
    "Kopyalamak için klavye kısayolunu kullanın.",
    "استخدم اختصار لوحة المفاتيح للنسخ."
  ],
  "Possible spelling errors": [
    "Posibles errores ortográficos",
    "Possibles errors ortogràfics",
    "Olası yazım hataları",
    "أخطاء إملائية محتملة"
  ],
  "Press Shift+F10 on a word for suggestions.": [
    "Pulsa Mayús+F10 en una palabra para ver sugerencias.",
    "Prem Maj+F10 sobre una paraula per veure suggeriments.",
    "Önerileri görmek için sözcüğün üzerindeyken Shift+F10 tuşlarına basın.",
    "اضغط على Shift+F10 عند الكلمة لعرض الاقتراحات."
  ]
};

export function liveLabel(english, locale) {
  const index = ["es", "ca", "tr", "ar"].indexOf(String(locale).toLowerCase().split(/[-_]/)[0]);
  return labels[english]?.[index] || english;
}
