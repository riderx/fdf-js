/*
 * English / French text for the whole site. English is the default.
 *
 *  - data-i18n="key"            -> element text
 *  - data-i18n-html="key"       -> element HTML (trusted strings below only)
 *  - data-i18n-title="key"      -> title attribute
 *  - data-i18n-aria-label="key" -> aria-label attribute
 *  - data-i18n-lang="key"       -> lang attribute (text written in another language)
 *  - class="i18n-block" lang="en|fr" -> whole blocks, shown for their language
 *
 * The choice is kept in localStorage; ?lang=fr or ?lang=en in the URL wins.
 */
(function () {
	"use strict";
	var STRINGS = {
		en: {
			'page.title': 'FDF JS',
			'header.title': 'Wireframe in JS <span>by Martin DONADIEU</span>',
			'menu.open': 'Menu',
			'menu.title': 'Upload file',
			'menu.data': 'Data',
			'menu.render': 'Render',
			'menu.remove': 'Remove',
			'menu.surface': 'Surface on/off',
			'menu.examples': 'Basic examples',
			'menu.images': 'Images',
			'menu.github': 'See on GitHub',
			'model.basic': 'Basic',
			'model.basicxxl': 'Basic XXL',
			'model.basic_color': 'Basic color',
			'model.42colors': '42 + colors',
			'model.valley': 'Valley',
			'model.ski': 'Ski',
			'model.bethoven': 'Beethoven',
			'model.vase': 'Vase',
			'info.open': 'Info',
			'info.openTitle': 'About this project (i)',
			'info.subtitle': 'Wireframe in the browser · Martin Donadieu, EPITECH promo 2017',
			'info.close': 'Close',
			'tab.about': 'About',
			'tab.timeline': 'Timeline',
			'tab.changelog': 'Changelog',
			'lang.button': 'FR',
			'lang.buttonTitle': 'Passer en français',
			'lang.code': 'fr',
			'status.empty': 'Nothing to render: no data.',
			'status.tooSmall': 'Nothing to draw: a map needs at least 2 points.',
			'status.invalid': 'Could not render this map: {error}',
			'status.paste': 'Paste fdf data in the Data box first.',
			'status.already': '{text} (already rendered)',
			'status.loading': 'Loading {name}...',
			'status.error': 'Could not load {name}: {error}. Open the page through a web server, not file://',
			'status.done': '{label}: {rows} x {cols} | parse {parse} ms, build {build} ms',
			'status.fetched': '{name} (fetch {ms} ms)',
			'status.textarea': 'text box',
			'placeholder.big': '{name}.fdf ({kb} KB, not shown)'
		},
		fr: {
			'page.title': 'FDF JS',
			'header.title': 'Fil de fer en JS <span>par Martin DONADIEU</span>',
			'menu.open': 'Menu',
			'menu.title': 'Charger un fichier',
			'menu.data': 'Données',
			'menu.render': 'Afficher',
			'menu.remove': 'Effacer',
			'menu.surface': 'Surface oui/non',
			'menu.examples': 'Exemples simples',
			'menu.images': 'Images',
			'menu.github': 'Voir sur GitHub',
			'model.basic': 'Simple',
			'model.basicxxl': 'Simple XXL',
			'model.basic_color': 'Simple en couleur',
			'model.42colors': '42 + couleurs',
			'model.valley': 'Vallée',
			'model.ski': 'Ski',
			'model.bethoven': 'Beethoven',
			'model.vase': 'Vase',
			'info.open': 'Infos',
			'info.openTitle': 'À propos du projet (i)',
			'info.subtitle': 'Le fil de fer dans le navigateur · Martin Donadieu, EPITECH promo 2017',
			'info.close': 'Fermer',
			'tab.about': 'À propos',
			'tab.timeline': 'Historique',
			'tab.changelog': 'Changements',
			'lang.button': 'EN',
			'lang.buttonTitle': 'Switch to English',
			'lang.code': 'en',
			'status.empty': 'Rien à afficher : aucune donnée.',
			'status.tooSmall': 'Rien à dessiner : une carte doit avoir au moins 2 points.',
			'status.invalid': 'Impossible d\'afficher cette carte : {error}',
			'status.paste': 'Collez d\'abord une carte fdf dans le champ Données.',
			'status.already': '{text} (déjà affichée)',
			'status.loading': 'Chargement de {name}...',
			'status.error': 'Impossible de charger {name} : {error}. Ouvrez la page via un serveur web, pas en file://',
			'status.done': '{label} : {rows} x {cols} | lecture {parse} ms, construction {build} ms',
			'status.fetched': '{name} (téléchargement {ms} ms)',
			'status.textarea': 'zone de texte',
			'placeholder.big': '{name}.fdf ({kb} Ko, non affiché)'
		}
	};
	var LANGS = ['en', 'fr'], DEFAULT = 'en', KEY = 'fdf-lang',
		lang = DEFAULT, listeners = [];

	/*
	 * Translate a key. A var may itself be { key, vars } to translate it too.
	 */
	function t(key, vars) {
		var s = (STRINGS[lang] && STRINGS[lang][key]) || STRINGS[DEFAULT][key] || key;
		return s.replace(/\{(\w+)\}/g, function (m, name) {
			var v = vars ? vars[name] : undefined;
			if (v && typeof v === 'object' && v.key)
				return t(v.key, v.vars);
			return v === undefined ? m : String(v);
		});
	}

	function each(selector, fn) {
		Array.prototype.forEach.call(document.querySelectorAll(selector), fn);
	}

	function apply() {
		document.documentElement.lang = lang;
		document.title = t('page.title');
		each('[data-i18n]', function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
		each('[data-i18n-html]', function (el) { el.innerHTML = t(el.getAttribute('data-i18n-html')); });
		each('[data-i18n-title]', function (el) { el.title = t(el.getAttribute('data-i18n-title')); });
		each('[data-i18n-aria-label]', function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria-label'))); });
		each('[data-i18n-lang]', function (el) { el.setAttribute('lang', t(el.getAttribute('data-i18n-lang'))); });
		listeners.forEach(function (fn) { fn(lang); });
	}

	function setLang(next, remember) {
		if (LANGS.indexOf(next) === -1)
			next = DEFAULT;
		lang = next;
		if (remember) {
			try { localStorage.setItem(KEY, lang); } catch (e) { /* private mode */ }
		}
		apply();
	}

	function initialLang() {
		var m = /[?&]lang=(\w+)/.exec(window.location.search);
		if (m && LANGS.indexOf(m[1]) !== -1)
			return m[1];
		try {
			var saved = localStorage.getItem(KEY);
			if (LANGS.indexOf(saved) !== -1)
				return saved;
		} catch (e) { /* private mode */ }
		return DEFAULT;
	}

	window.I18N = {
		t: t,
		lang: function () { return lang; },
		set: setLang,
		toggle: function () { setLang(lang === 'en' ? 'fr' : 'en', true); },
		onChange: function (fn) { listeners.push(fn); },
		apply: apply
	};

	lang = initialLang();
	document.documentElement.lang = lang;   // before first paint: picks the right blocks
	if (document.readyState === 'loading')
		document.addEventListener('DOMContentLoaded', apply);
	else
		apply();
})();
