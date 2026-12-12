import { liveLabel } from "./live-labels.js";

// Keep these in UI-language order (Spanish, Catalan, Turkish, Arabic).
// The English source string also serves as the fallback.
const labels = {
  Spelling: ["Ortografía", "Ortografia", "Yazım", "الإملاء"],
  "Language packs": ["Paquetes de idioma", "Paquets de llengua", "Dil paketleri", "حزم اللغات"],
  "Project dictionary": ["Diccionario del proyecto", "Diccionari del projecte", "Proje sözlüğü", "قاموس المشروع"],
  "Personal dictionary": ["Diccionario personal", "Diccionari personal", "Kişisel sözlük", "القاموس الشخصي"],
  "Check project spelling": [
    "Revisar la ortografía del proyecto",
    "Revisa l’ortografia del projecte",
    "Projenin yazımını denetle",
    "تدقيق إملاء المشروع"
  ],
  "Spelling not checked": [
    "Ortografía sin revisar",
    "Ortografia pendent de revisió",
    "Yazım denetlenmedi",
    "لم يُدقّق الإملاء"
  ],
  "Spelling warnings": ["Avisos de ortografía", "Avisos d’ortografia", "Yazım uyarıları", "تنبيهات إملائية"],
  "No spelling warnings": [
    "Sin avisos de ortografía",
    "Cap avís d’ortografia",
    "Yazım uyarısı yok",
    "لا توجد تنبيهات إملائية"
  ],
  "Scan cancelled": ["Revisión cancelada", "S’ha cancel·lat la revisió", "Denetim iptal edildi", "أُلغي التدقيق"],
  "Text changed. Run again.": [
    "El texto ha cambiado. Vuelve a revisarlo.",
    "El text ha canviat. Torna’l a revisar.",
    "Metin değişti. Yeniden denetleyin.",
    "تغيّر النص. أعد التدقيق."
  ],
  "Checking spelling": [
    "Revisando la ortografía",
    "S’està revisant l’ortografia",
    "Yazım denetleniyor",
    "جارٍ تدقيق الإملاء"
  ],
  Cancel: ["Cancelar", "Cancel·la", "İptal", "إلغاء"],
  Cancelled: ["Cancelado", "Cancel·lat", "İptal edildi", "أُلغي"],
  Next: ["Siguiente", "Següent", "Sonraki", "التالي"],
  Previous: ["Anterior", "Anterior", "Önceki", "السابق"],
  "Go to segment": ["Ir al segmento", "Ves al segment", "Segmente git", "الانتقال إلى المقطع"],
  Segment: ["Segmento", "Segment", "Segment", "المقطع"],
  "Showing first 50 warnings": [
    "Se muestran los primeros 50 avisos",
    "Es mostren els primers 50 avisos",
    "İlk 50 uyarı gösteriliyor",
    "تُعرض أول 50 تنبيهًا"
  ],
  "Choose a dictionary": ["Elegir un diccionario", "Tria un diccionari", "Sözlük seçin", "اختر قاموسًا"],
  "Dictionary missing": ["Falta el diccionario", "Falta el diccionari", "Sözlük eksik", "القاموس مفقود"],
  "No matching dictionary": [
    "No hay ningún diccionario compatible",
    "No hi ha cap diccionari compatible",
    "Eşleşen sözlük yok",
    "لا يوجد قاموس مطابق"
  ],
  "Available for this session": [
    "Disponible durante esta sesión",
    "Disponible durant aquesta sessió",
    "Bu oturumda kullanılabilir",
    "متاح لهذه الجلسة"
  ],
  "Keep the file to import it again.": [
    "Conserva el archivo para volver a importarlo.",
    "Conserva el fitxer per tornar-lo a importar.",
    "Yeniden içe aktarmak için dosyayı saklayın.",
    "احتفظ بالملف لاستيراده مجددًا."
  ],
  Later: ["Más tarde", "Més tard", "Daha sonra", "لاحقًا"],
  Close: ["Cerrar", "Tanca", "Kapat", "إغلاق"],
  Install: ["Instalar", "Instal·la", "Yükle", "تثبيت"],
  "Install from file": ["Instalar desde un archivo", "Instal·la des d’un fitxer", "Dosyadan yükle", "تثبيت من ملف"],
  Download: ["Descargar", "Baixa", "İndir", "تنزيل"],
  "Save pack file": [
    "Guardar el archivo del paquete",
    "Desa el fitxer del paquet",
    "Paket dosyasını kaydet",
    "حفظ ملف الحزمة"
  ],
  "Refresh catalogue": ["Actualizar el catálogo", "Actualitza el catàleg", "Kataloğu yenile", "تحديث الفهرس"],
  "Import catalogue": ["Importar catálogo", "Importa el catàleg", "Kataloğu içe aktar", "استيراد الفهرس"],
  Installed: ["Instalados", "Instal·lats", "Yüklü", "مثبّت"],
  "All languages": ["Todos los idiomas", "Totes les llengües", "Tüm diller", "كل اللغات"],
  "Search languages": ["Buscar idiomas", "Cerca llengües", "Dil ara", "البحث عن لغات"],
  "No matches": ["Sin coincidencias", "No hi ha coincidències", "Eşleşme yok", "لا توجد مطابقات"],
  Active: ["Activo", "Actiu", "Etkin", "نشط"],
  "Use for this project": [
    "Usar en este proyecto",
    "Utilitza’l en aquest projecte",
    "Bu projede kullan",
    "استخدام في هذا المشروع"
  ],
  Update: ["Actualizar", "Actualitza", "Güncelle", "تحديث"],
  Remove: ["Eliminar", "Suprimeix", "Kaldır", "إزالة"],
  Licence: ["Licencia", "Llicència", "Lisans", "الترخيص"],
  Withdrawn: ["Retirado", "Retirat", "Geri çekildi", "مسحوب"],
  Language: ["Idioma", "Llengua", "Dil", "اللغة"],
  Version: ["Versión", "Versió", "Sürüm", "الإصدار"],
  "Add word": ["Añadir palabra", "Afegeix una paraula", "Sözcük ekle", "إضافة كلمة"],
  "Search words": ["Buscar palabras", "Cerca paraules", "Sözcük ara", "البحث عن كلمات"],
  "No words yet": ["Aún no hay palabras", "Encara no hi ha cap paraula", "Henüz sözcük yok", "لا توجد كلمات بعد"],
  "New word": ["Nueva palabra", "Paraula nova", "Yeni sözcük", "كلمة جديدة"],
  "This project only": ["Solo este proyecto", "Només aquest projecte", "Yalnızca bu proje", "هذا المشروع فقط"],
  "All projects in this language": [
    "Todos los proyectos en este idioma",
    "Tots els projectes en aquesta llengua",
    "Bu dildeki tüm projeler",
    "كل المشاريع بهذه اللغة"
  ],
  "Open a project first.": [
    "Primero abre un proyecto.",
    "Obre un projecte primer.",
    "Önce bir proje açın.",
    "افتح مشروعًا أولًا."
  ],
  "Working…": ["Procesando…", "S’està processant…", "İşleniyor…", "جارٍ التنفيذ…"],
  Ready: ["Listo", "A punt", "Hazır", "جاهز"],
  "Could not load the dictionary.": [
    "No se ha podido cargar el diccionario.",
    "No s’ha pogut carregar el diccionari.",
    "Sözlük yüklenemedi.",
    "تعذّر تحميل القاموس."
  ],
  Reinstall: ["Reinstalar", "Torna a instal·lar", "Yeniden yükle", "إعادة التثبيت"],
  "Select a dictionary for this project.": [
    "Selecciona un diccionario para este proyecto.",
    "Tria un diccionari per a aquest projecte.",
    "Bu proje için bir sözlük seçin.",
    "اختر قاموسًا لهذا المشروع."
  ],
  "Project language": ["Idioma del proyecto", "Llengua del projecte", "Proje dili", "لغة المشروع"],
  "No dictionary is installed.": [
    "No hay ningún diccionario instalado.",
    "No hi ha cap diccionari instal·lat.",
    "Yüklü sözlük yok.",
    "لا يوجد قاموس مثبّت."
  ],
  "Dictionary verified.": [
    "Diccionario verificado.",
    "S’ha verificat el diccionari.",
    "Sözlük doğrulandı.",
    "تم التحقق من القاموس."
  ],
  "Catalogue updated.": [
    "Catálogo actualizado.",
    "S’ha actualitzat el catàleg.",
    "Katalog güncellendi.",
    "حُدّث الفهرس."
  ],
  "Remove this dictionary?": [
    "¿Quieres eliminar este diccionario?",
    "Vols suprimir aquest diccionari?",
    "Bu sözlük kaldırılsın mı?",
    "هل تريد إزالة هذا القاموس؟"
  ],
  "Use a downloaded pack file to install offline.": [
    "Para instalar sin conexión, usa el archivo de un paquete descargado.",
    "Per instal·lar sense connexió, utilitza el fitxer d’un paquet que hagis baixat.",
    "Çevrimdışı yüklemek için indirdiğiniz paket dosyasını kullanın.",
    "للتثبيت دون اتصال، استخدم ملف حزمة نزّلته من قبل."
  ],
  "Select a language pack to enable spellchecking.": [
    "Selecciona un paquete de idioma para activar la revisión ortográfica.",
    "Tria un paquet de llengua per activar la revisió ortogràfica.",
    "Yazım denetimini etkinleştirmek için bir dil paketi seçin.",
    "اختر حزمة لغة لتفعيل التدقيق الإملائي."
  ],
  "Open spelling settings": [
    "Abrir los ajustes de ortografía",
    "Obre la configuració d’ortografia",
    "Yazım ayarlarını aç",
    "فتح إعدادات التدقيق الإملائي"
  ],
  Saved: ["Guardado", "Desat", "Kaydedildi", "تم الحفظ"],
  Import: ["Importar", "Importa", "İçe aktar", "استيراد"],
  Search: ["Buscar", "Cerca", "Ara", "بحث"],
  "Check again": ["Volver a revisar", "Torna a revisar", "Yeniden denetle", "إعادة التدقيق"],
  "Unable to save.": ["No se ha podido guardar.", "No s’ha pogut desar.", "Kaydedilemedi.", "تعذّر الحفظ."],
  Unavailable: ["No disponible", "No disponible", "Kullanılamıyor", "غير متاح"],
  "Remove word": ["Eliminar palabra", "Suprimeix la paraula", "Sözcüğü kaldır", "إزالة الكلمة"],
  Open: ["Abrir", "Obre", "Aç", "فتح"],
  All: ["Todos", "Tots", "Tümü", "الكل"],
  Undo: ["Deshacer", "Desfés", "Geri al", "تراجع"],
  Warning: ["Aviso", "Avís", "Uyarı", "تنبيه"],
  "Pack manager": ["Gestor de paquetes", "Gestor de paquets", "Paket yöneticisi", "مدير الحزم"],
  "Spelling check": ["Revisión ortográfica", "Revisió ortogràfica", "Yazım denetimi", "التدقيق الإملائي"],
  Details: ["Detalles", "Detalls", "Ayrıntılar", "التفاصيل"],
  "Search dictionary": ["Buscar en el diccionario", "Cerca al diccionari", "Sözlükte ara", "البحث في القاموس"],
  "No project": ["Sin proyecto", "Cap projecte", "Proje yok", "لا يوجد مشروع"],
  Source: ["Origen", "Origen", "Kaynak", "المصدر"],
  "Download and install": ["Descargar e instalar", "Baixa i instal·la", "İndir ve yükle", "تنزيل وتثبيت"],
  "The previous dictionary is still available.": [
    "El diccionario anterior sigue disponible.",
    "El diccionari anterior continua disponible.",
    "Önceki sözlük hâlâ kullanılabilir.",
    "لا يزال القاموس السابق متاحًا."
  ],
  "Try again": ["Volver a intentarlo", "Torna-ho a provar", "Yeniden dene", "المحاولة مرة أخرى"]
};

export function spellingLabel(english, locale) {
  const index = ["es", "ca", "tr", "ar"].indexOf(String(locale).toLowerCase().split(/[-_]/)[0]);
  return labels[english]?.[index] || liveLabel(english, locale);
}
