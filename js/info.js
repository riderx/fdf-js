/*
 * Info dialog: open with the "Info" button or the "i" key,
 * close with Esc, the x button or a click on the backdrop.
 */
(function () {
	"use strict";
	var dialog = document.getElementById('info-dialog'),
		openBtn = document.getElementById('info-btn'),
		tabs = Array.prototype.slice.call(dialog.querySelectorAll('[role="tab"]'));

	function selectTab(tab) {
		tabs.forEach(function (t) {
			var selected = t === tab;
			t.setAttribute('aria-selected', selected ? 'true' : 'false');
			t.tabIndex = selected ? 0 : -1;
			document.getElementById(t.getAttribute('aria-controls')).hidden = !selected;
		});
		dialog.querySelector('.info-body').scrollTop = 0;
	}

	function open(tabId) {
		if (tabId)
			selectTab(document.getElementById(tabId));
		if (!dialog.open)
			dialog.showModal();
	}

	tabs.forEach(function (tab, i) {
		tab.addEventListener('click', function () { selectTab(tab); });
		tab.addEventListener('keydown', function (e) {
			var next = null;
			if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
			if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
			if (next) {
				selectTab(next);
				next.focus();
				e.preventDefault();
			}
		});
	});

	openBtn.addEventListener('click', function () { open(); });
	dialog.querySelector('.info-close').addEventListener('click', function () { dialog.close(); });

	// Close on a click outside the panel (on the backdrop).
	dialog.addEventListener('click', function (e) {
		var r = dialog.getBoundingClientRect();
		if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom))
			dialog.close();
	});

	document.addEventListener('keydown', function (e) {
		var tag = (e.target.tagName || '').toLowerCase();
		if (e.key === 'i' && !e.metaKey && !e.ctrlKey && !e.altKey && tag !== 'textarea' && tag !== 'input')
			open();
	});

	window.openInfo = open;
})();
