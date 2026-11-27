/* ==========================================================================
   DARWIN — UTILS
   Shared helpers used by both pages. No DOM assumptions.
   ========================================================================== */

   export function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  
  /* Lowercase + strip accents, so "Intermediário" matches "intermediario". */
  export function normalizeText(str) {
    return String(str)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
  
  /* CEFR code → Portuguese label shown in the UI. */
  const CEFR_LABELS = {
    A1: 'Iniciante',
    A2: 'Básico',
    B1: 'Intermediário',
    B2: 'Intermediário Alto',
    C1: 'Avançado',
    C2: 'Proficiente'
  };
  
  export function cefrLabel(code) {
    return CEFR_LABELS[String(code).toUpperCase()] || code;
  }
  
  /* CEFR code → lowercase data-level attribute (a1, b2, ...) for CSS. */
  export function cefrAttr(code) {
    return String(code).toLowerCase();
  }
