// HTML markup helpers.
class Html {
  static escapeAttr(text) {
    return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  }

  /** Text safe to put into markup. */
  static text(t) {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  static byId(id) { return document.getElementById(id); }
}
