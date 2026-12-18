/*
 * FDF JS - wireframe renderer for .fdf height maps.
 *
 * Performance notes:
 *  - Example maps live in models/*.fdf and are fetched only when clicked.
 *  - parseFDF() is a single pass over char codes: no split/replace/regex,
 *    no per-cell strings or objects.
 *  - Each grid point is stored once; edges are an index buffer drawn with
 *    THREE.LineSegments (one draw call).
 *  - The scene is only re-rendered when something changes.
 *  - The previous mesh's GPU buffers are disposed before a new one is added.
 */
var container, scene, camera, renderer, controls, mesh = null,
	renderPending = false,
	DEFAULT_COLOR = 0x0000ff,
	SPACING = 40,
	HEIGHT_SCALE = 5;

init();
requestRender();

/*
 * Init vars for Threejs
 */
function init() {
	"use strict";
	var VIEW_ANGLE = 45, NEAR = 1, FAR = 200000;

	scene = new THREE.Scene();
	camera = new THREE.PerspectiveCamera(VIEW_ANGLE, window.innerWidth / viewHeight(), NEAR, FAR);
	scene.add(camera);
	camera.position.set(0, 150, 400);
	camera.lookAt(scene.position);

	renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
	renderer.setClearColor(0x000000, 0.9);
	renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
	renderer.setSize(window.innerWidth, viewHeight());

	container = document.getElementById('ThreeJS');
	container.appendChild(renderer.domElement);

	controls = new THREE.OrbitControls(camera, renderer.domElement);
	controls.addEventListener('change', requestRender);

	window.addEventListener('resize', function () {
		renderer.setSize(window.innerWidth, viewHeight());
		camera.aspect = window.innerWidth / viewHeight();
		camera.updateProjectionMatrix();
		requestRender();
	}, false);

	scene.add(new THREE.AxisHelper(100));
	scene.fog = new THREE.FogExp2(0x333333, 0.00007);
}

function viewHeight() {
	return Math.max(1, window.innerHeight - 38);
}

/*
 * Render on demand: at most one frame per animation tick, only when needed.
 */
function requestRender() {
	if (renderPending)
		return;
	renderPending = true;
	requestAnimationFrame(function () {
		renderPending = false;
		renderer.render(scene, camera);
	});
}

/* Kept for the existing onclick handlers in index.html. */
function update() {
	requestRender();
}

/*
 * Remove the current fdf from the scene and free its GPU memory.
 */
function deletefdf() {
	if (mesh) {
		scene.remove(mesh);
		mesh.geometry.dispose();
		mesh.material.dispose();
		mesh = null;
	}
	requestRender();
}

function EmptyData() {
	var file = document.getElementById('filefdf');
	file.value = '';
	file.placeholder = '';
	setStatus('');
}

function setStatus(text) {
	var el = document.getElementById('fdf-status');
	if (el)
		el.textContent = text;
}

/*
 * Parse an fdf text in one pass.
 * Cells are separated by any whitespace, rows by "\n" (CRLF accepted).
 * A cell is "<int>" or "<int>,<hex color>" with an optional 0x / # prefix.
 * Rows may have different lengths (ragged maps); missing cells are skipped.
 *
 * Returns { rows, cols, rowLen: Int32Array, heights: Float32Array,
 *           colors: Int32Array }, with heights/colors laid out row-major
 * as rows * cols (unused cells of short rows are left at 0).
 */
function parseFDF(text) {
	"use strict";
	var len = text.length, i = 0, ch,
		H = [], C = [], rowLens = [], cur = 0, cols = 0;

	while (i < len) {
		ch = text.charCodeAt(i);
		if (ch === 10) {                        // \n: end of row
			if (cur > 0) {
				rowLens.push(cur);
				if (cur > cols)
					cols = cur;
				cur = 0;
			}
			i++;
			continue;
		}
		if (ch === 32 || ch === 9 || ch === 13) {   // space, tab, \r
			i++;
			continue;
		}

		var neg = false, v = 0, digits = 0, color = DEFAULT_COLOR;
		if (ch === 45 || ch === 43) {           // - or +
			neg = ch === 45;
			i++;
		}
		while (i < len && (ch = text.charCodeAt(i)) >= 48 && ch <= 57) {
			v = v * 10 + (ch - 48);
			i++;
			digits++;
		}
		if (i < len && ch === 44) {             // ",color"
			i++;
			if (text.charCodeAt(i) === 48 && (text.charCodeAt(i + 1) | 32) === 120)
				i += 2;                         // 0x / 0X
			else if (text.charCodeAt(i) === 35)
				i++;                            // #
			var c = 0, n = 0, d;
			while (i < len && (d = hexDigit(text.charCodeAt(i))) >= 0) {
				c = c * 16 + d;
				i++;
				n++;
			}
			if (n > 0)
				color = c & 0xffffff;
		}
		// Skip anything unexpected until the next separator.
		while (i < len && (ch = text.charCodeAt(i)) !== 32 && ch !== 10 && ch !== 9 && ch !== 13)
			i++;

		H.push(digits ? (neg ? -v : v) : 0);
		C.push(color);
		cur++;
	}
	if (cur > 0) {
		rowLens.push(cur);
		if (cur > cols)
			cols = cur;
	}

	var rows = rowLens.length,
		heights = new Float32Array(rows * cols),
		colors = new Int32Array(rows * cols),
		rowLen = new Int32Array(rowLens),
		k = 0, r, j;
	for (r = 0; r < rows; r++) {
		for (j = 0; j < rowLen[r]; j++, k++) {
			heights[r * cols + j] = H[k];
			colors[r * cols + j] = C[k];
		}
	}
	return { rows: rows, cols: cols, rowLen: rowLen, heights: heights, colors: colors };
}

function hexDigit(ch) {
	if (ch >= 48 && ch <= 57) return ch - 48;          // 0-9
	ch |= 32;                                          // lower-case
	if (ch >= 97 && ch <= 102) return ch - 87;         // a-f
	return -1;
}

/*
 * Build a single LineSegments mesh: one vertex per grid point,
 * edges to the right and below as an index buffer.
 */
function buildMesh(map) {
	"use strict";
	var rows = map.rows, cols = map.cols, rowLen = map.rowLen,
		n = rows * cols,
		positions = new Float32Array(n * 3),
		colors = new Float32Array(n * 3),
		xFact = -(SPACING / 2) * (cols - 1),
		zFact = -(SPACING / 2) * (rows - 1),
		edges = 0, r, j, p, c;

	for (r = 0; r < rows; r++) {
		edges += Math.max(0, rowLen[r] - 1);
		if (r + 1 < rows)
			edges += Math.min(rowLen[r], rowLen[r + 1]);
	}

	var IndexArray = n > 65535 ? Uint32Array : Uint16Array,
		index = new IndexArray(edges * 2),
		e = 0;

	for (r = 0; r < rows; r++) {
		var nextLen = r + 1 < rows ? rowLen[r + 1] : 0;
		for (j = 0; j < rowLen[r]; j++) {
			p = r * cols + j;
			positions[p * 3] = xFact + SPACING * j;
			positions[p * 3 + 1] = map.heights[p] * HEIGHT_SCALE;
			positions[p * 3 + 2] = zFact + SPACING * r;
			c = map.colors[p];
			colors[p * 3] = ((c >> 16) & 255) / 255;
			colors[p * 3 + 1] = ((c >> 8) & 255) / 255;
			colors[p * 3 + 2] = (c & 255) / 255;
			if (j + 1 < rowLen[r]) {
				index[e++] = p;
				index[e++] = p + 1;
			}
			if (j < nextLen) {
				index[e++] = p;
				index[e++] = p + cols;
			}
		}
	}

	var geometry = new THREE.BufferGeometry();
	geometry.setIndex(new THREE.BufferAttribute(index, 1));
	geometry.addAttribute('position', new THREE.BufferAttribute(positions, 3));
	geometry.addAttribute('color', new THREE.BufferAttribute(colors, 3));
	geometry.computeBoundingSphere();

	return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: THREE.VertexColors }));
}

/*
 * Parse text and replace the scene's fdf with it.
 */
function renderText(text, label) {
	var t0 = performance.now(),
		map = parseFDF(text),
		t1 = performance.now();

	deletefdf();
	if (map.rows === 0 || map.cols === 0) {
		setStatus('Nothing to render: no data.');
		return;
	}
	mesh = buildMesh(map);
	scene.add(mesh);
	var t2 = performance.now();
	requestRender();

	var msg = (label ? label + ': ' : '') + map.rows + ' x ' + map.cols +
		' | parse ' + (t1 - t0).toFixed(1) + ' ms, build ' + (t2 - t1).toFixed(1) + ' ms';
	setStatus(msg);
	if (window.console)
		console.log('[fdf] ' + msg);
}

/*
 * Render button: render what is in the textarea.
 */
function renderfdf() {
	var file = document.getElementById('filefdf');
	if (file.value)
		renderText(file.value, 'textarea');
	else if (file.placeholder)
		setStatus(file.placeholder + ' (already rendered)');
	else
		setStatus('Paste fdf data in the Data box first.');
}

/*
 * Load an example map on demand. The big maps are not copied into the
 * textarea (a 2 MB textarea is slow); only a note is shown.
 */
var INLINE_LIMIT = 50000;

function loadModel(name) {
	var file = document.getElementById('filefdf'),
		t0 = performance.now();
	setStatus('Loading ' + name + '...');
	fetch('models/' + name + '.fdf')
		.then(function (res) {
			if (!res.ok)
				throw new Error('HTTP ' + res.status);
			return res.text();
		})
		.then(function (text) {
			var fetchMs = (performance.now() - t0).toFixed(0);
			if (text.length <= INLINE_LIMIT) {
				file.value = text;
				file.placeholder = '';
			} else {
				file.value = '';
				file.placeholder = name + '.fdf (' + Math.round(text.length / 1024) + ' KB, not shown)';
			}
			renderText(text, name + ' (fetch ' + fetchMs + ' ms)');
		})
		.catch(function (err) {
			setStatus('Could not load ' + name + ': ' + err.message +
				'. Open the page through a web server, not file://');
		});
}
