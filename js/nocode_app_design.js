/*
 * The look of an application nocode-app-create builds: a theme (one of the presets of ngx-theme-apply, the brand color of
 * the user over it) turned into what the No Code contract writes and No Code Studio edits: the main color of the
 * application, its page background and thumbnail, named styles (one place to change the cards, the sections and the
 * lists), the colors of the buttons, and a style sheet that gives the inputs, the date picker and the card lists the
 * brand color (--ion-color-primary). It also tells the tone of a choice value (done, in progress, waiting, late...) for the
 * colors of the options and the dashboard, from words every status vocabulary shares, never from one application.
 * Pure functions: js/nocode_app.js calls them.
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeAppDesign = C8O.nocodeAppDesign || {};

(function () {
  var D = C8O.nocodeAppDesign;

  // ---- Colors ------------------------------------------------------------------------------------------------------

  function parseHex(value) {
    var m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value == null ? "" : value).trim());
    if (!m) { return null; }
    var h = m[1].length === 3 ? m[1].replace(/(.)/g, "$1$1") : m[1];
    return { r: parseInt(h.substring(0, 2), 16), g: parseInt(h.substring(2, 4), 16), b: parseInt(h.substring(4, 6), 16) };
  }

  function hex(c) {
    function part(v) {
      var s = Math.max(0, Math.min(255, Math.round(v))).toString(16);
      return s.length < 2 ? "0" + s : s;
    }
    return ("#" + part(c.r) + part(c.g) + part(c.b)).toUpperCase();
  }

  // weight of b in the mix, 0 to 1
  function mix(a, b, weight) {
    var ca = parseHex(a), cb = parseHex(b);
    return hex({ r: ca.r + (cb.r - ca.r) * weight, g: ca.g + (cb.g - ca.g) * weight, b: ca.b + (cb.b - ca.b) * weight });
  }

  function luminance(value) {
    var c = parseHex(value);
    function lin(v) { v = v / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }

  function contrast(a, b) {
    var la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  function readableOn(background, ink) {
    return contrast("#FFFFFF", background) >= contrast(ink, background) ? "#FFFFFF" : ink;
  }

  // Moves a color towards black (or white) until it reads at the contrast asked on a background.
  function withContrast(color, background, min, towards) {
    var out = hex(parseHex(color));
    for (var i = 1; i <= 25 && contrast(out, background) < min; i++) { out = mix(color, towards, i * 0.04); }
    return out;
  }

  function rgb(value) {
    var c = parseHex(value);
    return c.r + "," + c.g + "," + c.b;
  }

  // ---- Presets -----------------------------------------------------------------------------------------------------

  // The presets of ngx-theme-apply (js/tools_generators_ngx_theme.js): the same names, colors, radius and density, so a
  // low-code and a No Code application of the same user can look alike. bar: the color of the bar at the top.
  var PRESETS = {
    clean: { description: "clean and neutral, the default: indigo on white cards over a light grey page", primary: "#4F46E5", background: "#F6F7FB", text: "#111827", radius: 10, density: "comfortable", bar: "surface" },
    fresh: { description: "fresh and friendly: teal green, rounded cards, for field, health or education work", primary: "#0F766E", background: "#F4F8F7", text: "#0F1F1C", radius: 12, density: "comfortable", bar: "surface" },
    warm: { description: "warm: terracotta, rounded cards, for retail, hospitality or events", primary: "#C2410C", background: "#FAF7F4", text: "#1C1917", radius: 12, density: "comfortable", bar: "surface" },
    institutional: { description: "sober and institutional: deep blue-grey, colored top bar, small radius", primary: "#1F4E79", background: "#F3F5F8", text: "#17212E", radius: 6, density: "comfortable", bar: "primary" },
    modern: { description: "modern product: violet, rounded cards and soft shadows", primary: "#5B4BDB", background: "#F6F6FB", text: "#151728", radius: 14, density: "comfortable", bar: "surface" },
    dense: { description: "dense data screens: teal, dark top bar, compact spacing, square corners", primary: "#0B7285", background: "#EEF1F4", text: "#1B2430", radius: 4, density: "compact", bar: "dark" }
  };
  var DEFAULT_PRESET = "clean";
  var BARS = ["surface", "primary", "dark"];
  var TONES = { success: "#2B8A3E", warning: "#B7791F", danger: "#C92A2A", info: "#1D6FB8", muted: "#64748B" };
  D.PRESETS = PRESETS;
  D.DEFAULT_PRESET = DEFAULT_PRESET;

  // The theme of the spec: a preset name, or { preset, primary, background, radius, density, bar }. primary is the brand
  // color of the user (a charter, a logo, a site); the preset gives the rest. fail(path, message) refuses.
  D.normalizeTheme = function (raw, fail) {
    var given = raw == null ? {} : (typeof raw === "string" ? { preset: raw } : raw);
    if (!given || typeof given !== "object" || Array.isArray(given)) { fail("theme", "theme is a preset name or { preset, primary }"); }
    var presetName = String(given.preset || DEFAULT_PRESET).trim().toLowerCase();
    if (!PRESETS[presetName]) {
      fail("theme.preset", "preset is " + Object.keys(PRESETS).map(function (name) { return name + " (" + PRESETS[name].description + ")"; }).join(", "));
    }
    var preset = PRESETS[presetName];
    var out = { preset: presetName, brand: preset.primary, background: preset.background, text: preset.text, radius: preset.radius, density: preset.density, bar: preset.bar };
    ["primary", "background"].forEach(function (key) {
      if (given[key] == null || String(given[key]).trim() === "") { return; }
      if (!parseHex(given[key])) { fail("theme." + key, key + " is a color #RRGGBB or #RGB, not " + JSON.stringify(given[key])); }
      out[key === "primary" ? "brand" : key] = hex(parseHex(given[key]));
      if (key === "background") { out.backgroundGiven = true; }
    });
    if (given.radius != null) {
      var radius = Number(given.radius);
      if (!(radius >= 0 && radius <= 24)) { fail("theme.radius", "radius is a number of pixels from 0 to 24"); }
      out.radius = Math.round(radius);
    }
    if (given.density != null) {
      if (["comfortable", "compact"].indexOf(String(given.density)) < 0) { fail("theme.density", "density is comfortable or compact"); }
      out.density = String(given.density);
    }
    if (given.bar != null) {
      if (BARS.indexOf(String(given.bar)) < 0) { fail("theme.bar", "bar (the top bar) is " + BARS.join(", ")); }
      out.bar = String(given.bar);
    }
    return D.tokens(out);
  };

  // Every color the pages use, derived from the theme: a brand too light for a text on white is darkened for the texts,
  // buttons and links and stays the color of the bar and the accents.
  D.tokens = function (theme) {
    var surface = "#FFFFFF";
    var brand = hex(parseHex(theme.brand));
    var primary = withContrast(brand, surface, 4.5, "#000000");
    var t = {
      preset: theme.preset,
      brand: brand,
      primary: primary,
      onPrimary: readableOn(primary, "#111827"),
      primaryShade: mix(primary, "#000000", 0.12),
      primaryTint: mix(primary, "#FFFFFF", 0.1),
      soft: mix(brand, surface, 0.9),
      softBorder: mix(brand, surface, 0.75),
      background: hex(parseHex(theme.background)),
      surface: surface,
      text: hex(parseHex(theme.text)),
      muted: TONES.muted,
      border: mix(hex(parseHex(theme.background)), hex(parseHex(theme.text)), 0.1),
      radius: theme.radius,
      density: theme.density,
      bar: theme.bar,
      backgroundGiven: theme.backgroundGiven === true,
      tones: TONES
    };
    t.pad = t.density === "compact" ? 12 : 16;
    t.gap = t.density === "compact" ? 12 : 16;
    if (t.bar === "primary") { t.barColor = brand; }
    else if (t.bar === "dark") { t.barColor = mix("#111827", brand, 0.12); }
    else { t.barColor = surface; }
    t.barText = readableOn(t.barColor, "#111827");
    return t;
  };

  // ---- What the form writes ----------------------------------------------------------------------------------------

  // The root of the reduced form: main color (the bar), page background, thumbnail, style sheet and named styles. With the
  // theme of C8Oforms (D.themed): the theme of the application instead of the colors, the page background of its preset
  // unless the spec gave one.
  D.root = function (t, lang) {
    if (t.themed) {
      var themedRoot = { thumbnailColor: t.brand, theme: D.appTheme(t), config: { styles: D.namedStyles(t, lang) } };
      if (t.backgroundGiven) { themedRoot.backgroundColor = t.background; }
      return themedRoot;
    }
    var root = {
      backgroundColor: t.background,
      thumbnailColor: t.brand,
      styleSheet: D.styleSheet(t),
      config: { styles: D.namedStyles(t, lang) }
    };
    // A white bar stays the bar of the publication: C8Oforms 2.4 draws the icons of the bar of the preview white over a
    // white main color.
    if (t.bar !== "surface") {
      root.themeColor = t.barColor;
      root.themeTextColor = t.barText;
    }
    return root;
  };

  // The Ionic primary color of the application: inputs, radios, the date picker, the chosen card of a list, the pager.
  D.styleSheet = function (t) {
    return ":root {\n" +
      "  --ion-color-primary: " + t.primary + ";\n" +
      "  --ion-color-primary-rgb: " + rgb(t.primary) + ";\n" +
      "  --ion-color-primary-contrast: " + t.onPrimary + ";\n" +
      "  --ion-color-primary-contrast-rgb: " + rgb(t.onPrimary) + ";\n" +
      "  --ion-color-primary-shade: " + t.primaryShade + ";\n" +
      "  --ion-color-primary-tint: " + t.primaryTint + ";\n" +
      "}\n";
  };

  var STYLE_NAMES = {
    fr: { section: "Carte de section", dataView: "Carte de données", card: "Carte", panel: "Panneau", hero: "Bandeau d'accueil", toolbar: "Barre de recherche", readonly: "Valeur affichée" },
    en: { section: "Section card", dataView: "Data card", card: "Card", panel: "Panel", hero: "Home banner", toolbar: "Search bar", readonly: "Value shown" }
  };

  // The named styles of the visible surfaces (sections, lists and charts, cards, the home banner, the search bar): the user
  // changes their look in one place. Not the role styles of namedStyles (st_role_*): C8Oforms 2.4 validates the spacing
  // of a component on its own box style only, so every component also carries its margin (js/nocode_app.js), and a form
  // holding st_role_* styles would give them to the components an edit adds.
  D.namedStyles = function (t, lang) {
    var names = STYLE_NAMES[lang] || STYLE_NAMES.en;
    // with the theme of C8Oforms the surfaces take the styles of the product (D.styleId): only the value shown remains
    if (t.themed) {
      return [{ id: "st_readonly", name: names.readonly, componentBoxStyle: { states: { readOnly: { backgroundColor: "transparent", borderColor: "transparent", textColor: "theme:text", opacity: "1" } } } }];
    }
    var radius = t.radius + "px";
    var line = "1px solid " + t.border;
    var phone = { padding: "12px" };
    return [
      { id: "st_section", name: names.section, boxStyle: { margin: "0 0 24px 0", padding: t.pad + "px " + t.pad + "px 4px " + t.pad + "px", border: line, borderRadius: radius, backgroundColor: t.surface, boxShadow: "sm" } },
      { id: "st_data", name: names.dataView, boxStyle: { margin: "0 0 24px 0", padding: t.pad + "px", border: line, borderRadius: radius, backgroundColor: t.surface, boxShadow: "sm", screens: { phone: phone } } },
      { id: "st_card", name: names.card, boxStyle: { margin: "8px", padding: (t.pad + 4) + "px", border: line, borderRadius: radius, backgroundColor: t.surface, boxShadow: "sm", states: { hover: { borderColor: t.softBorder, boxShadow: "md" } } } },
      { id: "st_panel", name: names.panel, boxStyle: { margin: "8px", padding: t.pad + "px", border: line, borderRadius: radius, backgroundColor: t.surface, boxShadow: "sm", screens: { phone: phone } } },
      { id: "st_hero", name: names.hero, boxStyle: { margin: "0 0 24px 0", padding: "32px", border: "0", borderRadius: radius, backgroundColor: t.brand, screens: { phone: { padding: "20px" } } } },
      { id: "st_toolbar", name: names.toolbar, boxStyle: { margin: "0 0 16px 0", padding: "12px 12px 0 12px", border: line, borderRadius: radius, backgroundColor: t.surface } },
      // a value shown, not entered: the field of a detail page reads as text, without the grey of a disabled input
      { id: "st_readonly", name: names.readonly, componentBoxStyle: { states: { readOnly: { backgroundColor: "transparent", borderColor: "transparent", textColor: t.text, opacity: "1" } } } }
    ];
  };

  // The colors of a button of a variant: the variant's fill, the theme's colors. With the theme of C8Oforms, the style of
  // the product of the variant instead (D.buttonStyle).
  D.button = function (t, variant) {
    if (variant === "primary") { return { backgroundColor: t.primary, color: t.onPrimary }; }
    if (variant === "secondary") { return { backgroundColor: "transparent", color: t.primary, componentBoxStyle: { border: "1px solid " + t.primary } }; }
    if (variant === "ghost") { return { backgroundColor: "transparent", color: t.primary }; }
    return {};
  };

  function escapeHtml(value) {
    return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  D.escapeHtml = escapeHtml;

  // The head of a page: the name of the application in small capitals in the brand color, the title, the subtitle.
  D.pageHead = function (t, appName, title, subtitle) {
    var html = "<p style=\"margin:0 0 4px 0;font-size:12px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:" + t.primary + "\">" + escapeHtml(appName) + "</p>" +
      "<h2 style=\"margin:0;font-size:1.6rem;line-height:1.25;font-weight:700;color:" + t.text + "\">" + escapeHtml(title) + "</h2>";
    if (subtitle) { html += "<p style=\"margin:6px 0 0 0;color:" + t.muted + "\">" + escapeHtml(subtitle) + "</p>"; }
    return html;
  };

  // The banner of the home page, on the brand color.
  D.heroHtml = function (t, appName, subtitle) {
    var ink = readableOn(t.brand, "#111827");
    var soft = ink === "#FFFFFF" ? "rgba(255,255,255,0.82)" : "rgba(17,24,39,0.72)";
    return "<h1 style=\"margin:0;font-size:2rem;line-height:1.2;font-weight:700;color:" + ink + "\">" + escapeHtml(appName) + "</h1>" +
      (subtitle ? "<p style=\"margin:8px 0 0 0;font-size:1.05rem;color:" + soft + "\">" + escapeHtml(subtitle) + "</p>" : "");
  };

  // A card of the home page: a badge with the initial, the title, one line saying what the page is for.
  D.cardHtml = function (t, title, text) {
    var initial = String(title).trim().charAt(0).toUpperCase();
    if (t.themed) {
      return "<h3 class=\"c8o-subtitle\"><span class=\"c8o-badge c8o-tone-primary\">" + escapeHtml(initial) + "</span> " + escapeHtml(title) + "</h3>" +
        "<p class=\"c8o-muted\">" + escapeHtml(text) + "</p>";
    }
    return "<div style=\"display:flex;align-items:center;gap:12px;margin:0 0 8px 0\">" +
      "<span style=\"display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:" + Math.max(8, t.radius) + "px;background:" + t.soft + ";color:" + t.primary + ";font-weight:700;font-size:18px\">" + escapeHtml(initial) + "</span>" +
      "<span style=\"font-size:1.1rem;font-weight:700;color:" + t.text + "\">" + escapeHtml(title) + "</span></div>" +
      "<p style=\"margin:0;color:" + t.muted + "\">" + escapeHtml(text) + "</p>";
  };

  // A section title inside a page (the dashboard).
  D.sectionTitle = function (t, title, hint) {
    if (t.themed) { return "<h3 class=\"c8o-title\">" + escapeHtml(title) + "</h3>" + (hint ? "<p class=\"c8o-muted\">" + escapeHtml(hint) + "</p>" : ""); }
    return "<h3 style=\"margin:0;font-size:1.05rem;font-weight:700;color:" + t.text + "\">" + escapeHtml(title) + "</h3>" +
      (hint ? "<p style=\"margin:2px 0 0 0;font-size:0.9rem;color:" + t.muted + "\">" + escapeHtml(hint) + "</p>" : "");
  };

  // The HTML of a KPI card of a card list: its label, its figure, its hint line (columns Label, Value and Hint of the rows).
  D.kpiTemplate = function (t) {
    // the indicator tile of the product: the name, the figure, the line under it, in a card of the theme; blocks rather than
    // paragraphs, whose margins in a card list go over those of the text classes (bench 10/12, C8Oforms 2.4.0-beta19)
    if (t.themed) {
      return "<div class=\"c8o-eyebrow\">{{value: Label}}</div><div class=\"c8o-figure\">{{value: Value}}</div><div class=\"c8o-muted\">{{value: Hint}}</div>";
    }
    return "<div style=\"border-left:4px solid " + t.brand + ";padding:2px 0 2px 12px\">" +
      "<div style=\"font-size:12px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:" + t.muted + "\">{{value: Label}}</div>" +
      "<div style=\"margin:6px 0 2px 0;font-size:1.9rem;line-height:1.1;font-weight:700;color:" + t.text + "\">{{value: Value}}</div>" +
      "<div style=\"font-size:0.85rem;color:" + t.muted + "\">{{value: Hint}}</div></div>";
  };

  // The HTML of a card of the breakdown (one group of rows): the value of the group and its count on one line, the total
  // of a number under them. The viewer draws a choice as its colored pill and aligns a number on the right: each line is
  // a flex row that keeps them apart.
  D.groupTemplate = function (t, column, countKey, hintKey, hintLabel) {
    if (t.themed) {
      var line = "display:flex;align-items:center;justify-content:space-between";
      return "<div style=\"" + line + "\"><span>{{value: " + column + "}}</span><span class=\"c8o-title\">{{value: " + countKey + "}}</span></div>" +
        // one line of text that wraps as a sentence in a narrow card (bench 10/12: two flex items squeezed the value)
        (hintKey ? "<div class=\"c8o-muted\">" + escapeHtml(hintLabel || "") + " <b>{{value: " + hintKey + "}}</b></div>" : "");
    }
    var row = "display:flex;align-items:center;justify-content:space-between;gap:8px";
    return "<div style=\"" + row + "\"><div style=\"font-weight:600;color:" + t.text + "\">{{value: " + column + "}}</div>" +
      "<div style=\"font-size:1.6rem;line-height:1.1;font-weight:700;color:" + t.primary + "\">{{value: " + countKey + "}}</div></div>" +
      (hintKey ? "<div style=\"" + row + ";margin:8px 0 0 0;font-size:0.85rem;color:" + t.muted + "\"><div>" + escapeHtml(hintLabel || "") + "</div><div>{{value: " + hintKey + "}}</div></div>" : "");
  };

  // The empty state of a dashboard: a round badge, a title, one line saying when it fills in.
  D.emptyHtml = function (t, title, text) {
    if (t.themed) {
      return "<div style=\"text-align:center\"><p class=\"c8o-figure\">0</p><h3 class=\"c8o-title\">" + escapeHtml(title) + "</h3>" +
        "<p class=\"c8o-muted\">" + escapeHtml(text) + "</p></div>";
    }
    return "<div style=\"text-align:center\">" +
      "<div style=\"display:inline-flex;align-items:center;justify-content:center;width:56px;height:56px;border-radius:50%;background:" + t.soft + ";color:" + t.primary + ";font-size:26px;font-weight:700;margin:0 0 12px 0\">0</div>" +
      "<p style=\"margin:0;font-size:1.1rem;font-weight:700;color:" + t.text + "\">" + escapeHtml(title) + "</p>" +
      "<p style=\"margin:6px 0 0 0;color:" + t.muted + "\">" + escapeHtml(text) + "</p></div>";
  };

  // The look of the cards of a card list, from the theme.
  D.cardsLook = function (t) {
    // the border, radius, shadow and accent of the cards are those of the theme of C8Oforms
    if (t.themed) { return { cardGap: t.gap, cardPadding: t.pad + 2 }; }
    return { cardRadius: t.radius, cardBorderColor: t.border, cardBorderWidth: 1, cardShadow: "small", cardAccentColor: t.brand, cardGap: t.gap, cardPadding: t.pad + 2 };
  };

  // ---- The theme of C8Oforms (contract v93 to v95) ------------------------------------------------------------------

  // A C8Oforms that serves the theme of the application (rootFields.theme), the header a page draws (page.header) and the
  // styles of the product (c8o:*, with the text classes of the theme) gets them instead of colors written by hand: the
  // user then changes the whole look in Settings > Styles > Theme. features: C8O.nocodeForms.servedFeatures.
  var THEMED_STYLES = ["c8o:banner", "c8o:panel", "c8o:section", "c8o:button", "c8o:button-outline", "c8o:button-subtle"];
  D.themed = function (features) {
    var f = features || {};
    var styles = Array.isArray(f.productStyles) ? f.productStyles : [];
    return f.theme === true && f.pageHeader === true && THEMED_STYLES.every(function (id) { return styles.indexOf(id) >= 0; });
  };

  // The preset of C8Oforms of the same character (its fonts, secondary and status colors, shadow), with the main color,
  // the radius and the density of ours.
  var APP_PRESETS = { clean: "classic", fresh: "emerald", warm: "coral", institutional: "navy", modern: "classic", dense: "slate" };
  D.appTheme = function (t) {
    var radius = t.radius <= 0 ? "none" : (t.radius <= 7 ? "sm" : (t.radius <= 14 ? "md" : "lg"));
    return { preset: APP_PRESETS[t.preset] || "classic", color: t.brand, radius: radius, density: t.density === "compact" ? "compact" : "normal" };
  };

  // The style of the product of a surface of ours (a named style id), with the theme of C8Oforms.
  var PRODUCT_OF = { st_section: "c8o:section", st_data: "c8o:panel", st_card: "c8o:panel", st_panel: "c8o:panel", st_toolbar: "c8o:panel", st_hero: "c8o:banner" };
  D.styleId = function (t, id) { return t.themed && PRODUCT_OF[id] ? PRODUCT_OF[id] : id; };
  // The style of the product of a button variant.
  var BUTTON_STYLES = { primary: "c8o:button", secondary: "c8o:button-outline", ghost: "c8o:button-subtle" };
  D.buttonStyle = function (variant) { return BUTTON_STYLES[variant] || null; };

  // ---- Tones of choice values --------------------------------------------------------------------------------------

  // Words shared by status vocabularies (French and English), compared without case or accents, at the start of a word.
  var TONE_WORDS = {
    success: ["termin", "clotur", "clos", "ferme", "resolu", "livre", "paye", "regle", "valide", "approuv", "accepte", "gagne", "fait", "realise", "traite", "complet", "acheve", "signe",
      "done", "closed", "complete", "resolved", "delivered", "paid", "approved", "accepted", "won", "finished", "signed", "ok"],
    danger: ["retard", "en retard", "bloqu", "refus", "rejet", "urgent", "critique", "perdu", "echec", "echoue", "litige", "incident", "impaye",
      "late", "overdue", "blocked", "refused", "rejected", "critical", "lost", "failed", "disputed", "unpaid"],
    info: ["en cours", "ouvert", "demarr", "commence", "assign", "pris en charge", "actif", "active",
      "in progress", "ongoing", "open", "started", "assigned"],
    warning: ["attente", "en attente", "planifi", "prevu", "a faire", "a valider", "a traiter", "nouveau", "nouvelle", "soumis", "propos", "negoci", "relance", "prospect", "qualif", "devis", "a venir",
      "pending", "planned", "scheduled", "to do", "todo", "new", "submitted", "proposal", "negotiat", "review", "waiting", "upcoming", "quote"],
    muted: ["annul", "archiv", "brouillon", "abandon", "inactif", "suspendu", "sans suite",
      "cancel", "archived", "draft", "abandoned", "inactive", "on hold", "suspended"]
  };
  var TONE_ORDER = ["muted", "danger", "success", "info", "warning"];
  // Short answers compared as whole words (a yes/no column becomes Oui/Non or Yes/No).
  var TONE_ANSWERS = { oui: "success", yes: "success", non: "muted", no: "muted" };
  // Baserow option colors of each tone (light ones: the list shows them as pills).
  var OPTION_COLORS = { success: "light-green", danger: "light-red", info: "light-blue", warning: "light-orange", muted: "light-gray" };
  var NEUTRAL_COLORS = ["light-blue", "light-purple", "light-cyan", "light-pink", "light-brown", "light-yellow", "light-gray"];
  var STATUS_NAMES = ["statut", "status", "etat", "state", "etape", "stage", "phase", "avancement", "progress", "situation", "decision"];

  function fold(text) {
    var map = { "à": "a", "â": "a", "ä": "a", "á": "a", "ç": "c", "é": "e", "è": "e", "ê": "e", "ë": "e", "î": "i", "ï": "i", "í": "i", "ô": "o", "ö": "o", "ó": "o", "ù": "u", "û": "u", "ü": "u", "ú": "u", "œ": "oe", "æ": "ae" };
    return String(text == null ? "" : text).toLowerCase().replace(/[^\u0000-\u007f]/g, function (c) { return map[c] || c; }).replace(/[^a-z0-9]+/g, " ").trim();
  }

  // The tone of a value: success, danger, info, warning, muted or null.
  D.tone = function (value) {
    var text = " " + fold(value) + " ";
    if (text.trim() === "") { return null; }
    if (TONE_ANSWERS[text.trim()]) { return TONE_ANSWERS[text.trim()]; }
    for (var o = 0; o < TONE_ORDER.length; o++) {
      var words = TONE_WORDS[TONE_ORDER[o]];
      for (var w = 0; w < words.length; w++) {
        if (text.indexOf(" " + words[w]) >= 0) { return TONE_ORDER[o]; }
      }
    }
    return null;
  };

  // The options of a new single select with the colors of their tone (a done state green, a late one red...), the others
  // in calm colors by position: Baserow gives them its colors in turn otherwise (a "Done" orange).
  D.optionsWithColors = function (options) {
    var spare = 0;
    return options.map(function (value) {
      var tone = D.tone(value);
      return { value: value, color: tone ? OPTION_COLORS[tone] : NEUTRAL_COLORS[spare++ % NEUTRAL_COLORS.length] };
    });
  };

  // Whether a single select reads as a status: its name says so, or its values have a closing tone and another one.
  D.isStatus = function (name, values) {
    var folded = fold(name);
    if (STATUS_NAMES.some(function (word) { return (" " + folded + " ").indexOf(" " + word) >= 0; })) { return true; }
    var tones = values.map(D.tone);
    var closing = tones.some(function (tone) { return tone === "success" || tone === "muted"; });
    var open = tones.some(function (tone) { return tone === "info" || tone === "warning" || tone === "danger"; });
    return closing && open;
  };

  // The values of a status still to handle: neither done nor set aside.
  D.openValues = function (values) {
    return values.filter(function (value) { var tone = D.tone(value); return tone !== "success" && tone !== "muted"; });
  };

  D.toneColor = function (tone) { return TONES[tone] || TONES.muted; };
  D.contrast = contrast;
  D.mix = mix;
})();
