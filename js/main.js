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
 *
 * Rendering notes:
 *  - Each map is drawn as a lit, colored surface plus its wireframe.
 *    The wireframe fades out when the grid gets denser than a few pixels
 *    on screen, so a zoomed-out map shows its shape and colors instead of
 *    aliasing noise.
 *  - The camera is fitted to every newly loaded map.
 *  - Maps without any explicit color are colored by height.
 */
var container, scene, camera, renderer, controls, mesh = null,
	renderPending = false,
	showSurface = true,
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
	controls.zoomSpeed = 1.5;
	// OrbitControls pans with the arrow keys from a window listener. Turn that
	// off while typing or while a dialog is open (capture runs first).
	window.addEventListener('keydown', function (e) {
		var tag = (e.target && e.target.tagName || '').toLowerCase(),
			dialog = document.querySelector('dialog[open]');
		controls.noKeys = !!dialog || tag === 'textarea' || tag === 'input' || tag === 'select';
	}, true);

	window.addEventListener('resize', function () {
		renderer.setSize(window.innerWidth, viewHeight());
		camera.aspect = window.innerWidth / viewHeight();
		camera.updateProjectionMatrix();
		requestRender();
	}, false);

	scene.add(new THREE.AxisHelper(100));

	// Lights only affect the surface (lines use a basic material).
	scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 0.75));
	var sun = new THREE.DirectionalLight(0xffffff, 0.55);
	sun.position.set(-1, 2, 1.5);
	scene.add(sun);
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
		updateLineFade();
		renderer.render(scene, camera);
	});
}

/*
 * Fade the wireframe when grid cells get smaller than a few pixels.
 * Without the surface the wireframe stays fully opaque.
 */
function updateLineFade() {
	if (!mesh)
		return;
	var lines = mesh.userData.lines, opacity = 1;
	if (showSurface) {
		var dist = camera.position.distanceTo(controls.target),
			pxPerUnit = viewHeight() / (2 * dist * Math.tan(camera.fov * Math.PI / 360)),
			cellPx = SPACING * pxPerUnit;
		opacity = Math.max(0, Math.min(1, (cellPx - 2) / 6));
	}
	lines.material.opacity = opacity;
	lines.visible = opacity > 0.02;
	// Darken the surface while the wireframe is visible so the lines stand
	// out; show the true colors once the lines have faded out.
	var k = 1 - 0.45 * opacity;
	mesh.userData.surface.material.color.setRGB(k, k, k);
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
		mesh.children.forEach(function (child) {
			child.material.dispose();
		});
		// Surface and lines share one geometry.
		mesh.userData.lines.geometry.dispose();
		mesh.userData.surface.geometry.dispose();
		mesh = null;
	}
	requestRender();
}

function EmptyData() {
	var file = document.getElementById('filefdf');
	loadSeq++;          // a map still downloading must not come back
	file.value = '';
	setPlaceholder(null);
	setStatus(null);
}

/*
 * Status line and textarea placeholder are stored as translation keys so
 * they can be shown again in the other language (see js/i18n.js).
 */
var statusMsg = null, placeholderMsg = null;

function setStatus(key, vars) {
	statusMsg = key ? { key: key, vars: vars } : null;
	showMessages();
}

function setPlaceholder(msg) {
	placeholderMsg = msg;
	showMessages();
}

function showMessages() {
	var el = document.getElementById('fdf-status'),
		file = document.getElementById('filefdf');
	if (el)
		el.textContent = statusMsg ? I18N.t(statusMsg.key, statusMsg.vars) : '';
	if (file)
		file.placeholder = placeholderMsg ? I18N.t(placeholderMsg.key, placeholderMsg.vars) : '';
}

I18N.onChange(showMessages);

/*
 * Parse an fdf text in one pass.
 * Cells are separated by any whitespace, rows by "\n" (CRLF accepted).
 * A cell is "<int>" or "<int>,<hex color>" with an optional 0x / # prefix.
 * Rows may have different lengths (ragged maps); missing cells are skipped.
 *
 * Returns { rows, cols, rowLen: Int32Array, heights: Float32Array,
 *           colors: Int32Array, hasColor }, with heights/colors laid out row-major
 * as rows * cols (unused cells of short rows are left at 0).
 */
function parseFDF(text) {
	"use strict";
	var len = text.length, i = 0, ch,
		H = [], C = [], rowLens = [], cur = 0, cols = 0, hasColor = false;

	while (i < len) {
		ch = text.charCodeAt(i);
		if (ch === 13 && text.charCodeAt(i + 1) === 10) {  // \r\n: let \n end the row
			i++;
			continue;
		}
		if (ch === 10 || ch === 13) {           // \n, or a lone \r (old Mac files): end of row
			if (cur > 0) {
				rowLens.push(cur);
				if (cur > cols)
					cols = cur;
				cur = 0;
			}
			i++;
			continue;
		}
		if (isBlank(ch)) {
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
			if (n > 0) {
				color = c & 0xffffff;
				hasColor = true;
			}
		}
		// Skip anything unexpected until the next separator.
		while (i < len && (ch = text.charCodeAt(i)) !== 10 && ch !== 13 && !isBlank(ch))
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
	return { rows: rows, cols: cols, rowLen: rowLen, heights: heights, colors: colors, hasColor: hasColor };
}

/* Space, tab, vertical tab, form feed, no-break space, byte order mark. */
function isBlank(ch) {
	return ch === 32 || ch === 9 || ch === 11 || ch === 12 || ch === 0xa0 || ch === 0xfeff;
}

function hexDigit(ch) {
	if (ch >= 48 && ch <= 57) return ch - 48;          // 0-9
	ch |= 32;                                          // lower-case
	if (ch >= 97 && ch <= 102) return ch - 87;         // a-f
	return -1;
}

/*
 * Color ramp for maps without explicit colors (by normalized height).
 */
var HEIGHT_RAMP = [
	[0.00, 0x2c4fa8],
	[0.30, 0x1f9e89],
	[0.60, 0x9bd04a],
	[0.85, 0xe8d04a],
	[1.00, 0xffffff]
];

function rampColor(t, out, o) {
	var k = 1;
	while (k < HEIGHT_RAMP.length - 1 && t > HEIGHT_RAMP[k][0])
		k++;
	var a = HEIGHT_RAMP[k - 1], b = HEIGHT_RAMP[k],
		f = Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0]))),
		ca = a[1], cb = b[1];
	out[o] = (((ca >> 16) & 255) * (1 - f) + ((cb >> 16) & 255) * f) / 255;
	out[o + 1] = (((ca >> 8) & 255) * (1 - f) + ((cb >> 8) & 255) * f) / 255;
	out[o + 2] = ((ca & 255) * (1 - f) + (cb & 255) * f) / 255;
}

/*
 * Build the map: one vertex per grid point, shared by
 *  - a LineSegments wireframe (edges right and down, as an index buffer),
 *  - a lit triangle surface (two triangles per complete cell).
 * Returns a THREE.Object3D with userData.lines / userData.surface.
 */
function buildMesh(map) {
	"use strict";
	var rows = map.rows, cols = map.cols, rowLen = map.rowLen,
		n = rows * cols,
		positions = new Float32Array(n * 3),
		colors = new Float32Array(n * 3),
		xFact = -(SPACING / 2) * (cols - 1),
		zFact = -(SPACING / 2) * (rows - 1),
		edges = 0, cells = 0, r, j, p, c, nextLen;

	var hMin = Infinity, hMax = -Infinity;
	for (r = 0; r < rows; r++) {
		edges += Math.max(0, rowLen[r] - 1);
		if (r + 1 < rows) {
			nextLen = Math.min(rowLen[r], rowLen[r + 1]);
			edges += nextLen;
			cells += Math.max(0, nextLen - 1);
		}
		for (j = 0; j < rowLen[r]; j++) {
			var h = map.heights[r * cols + j];
			if (h < hMin) hMin = h;
			if (h > hMax) hMax = h;
		}
	}
	var useRamp = !map.hasColor && hMax > hMin;

	var IndexArray = n > 65535 ? Uint32Array : Uint16Array,
		lineIndex = new IndexArray(edges * 2),
		triIndex = new IndexArray(cells * 6),
		e = 0, t = 0;

	for (r = 0; r < rows; r++) {
		nextLen = r + 1 < rows ? rowLen[r + 1] : 0;
		for (j = 0; j < rowLen[r]; j++) {
			p = r * cols + j;
			positions[p * 3] = xFact + SPACING * j;
			positions[p * 3 + 1] = map.heights[p] * HEIGHT_SCALE;
			positions[p * 3 + 2] = zFact + SPACING * r;
			if (useRamp) {
				rampColor((map.heights[p] - hMin) / (hMax - hMin), colors, p * 3);
			} else {
				c = map.colors[p];
				colors[p * 3] = ((c >> 16) & 255) / 255;
				colors[p * 3 + 1] = ((c >> 8) & 255) / 255;
				colors[p * 3 + 2] = (c & 255) / 255;
			}

			if (j + 1 < rowLen[r]) {
				lineIndex[e++] = p;
				lineIndex[e++] = p + 1;
			}
			if (j < nextLen) {
				lineIndex[e++] = p;
				lineIndex[e++] = p + cols;
				if (j + 1 < Math.min(rowLen[r], nextLen)) {
					triIndex[t++] = p;
					triIndex[t++] = p + cols;
					triIndex[t++] = p + 1;
					triIndex[t++] = p + 1;
					triIndex[t++] = p + cols;
					triIndex[t++] = p + cols + 1;
				}
			}
		}
	}

	var position = new THREE.BufferAttribute(positions, 3);

	var lineGeometry = new THREE.BufferGeometry();
	lineGeometry.setIndex(new THREE.BufferAttribute(lineIndex, 1));
	lineGeometry.addAttribute('position', position);
	lineGeometry.addAttribute('color', new THREE.BufferAttribute(colors, 3));
	lineGeometry.computeBoundingSphere();
	var lines = new THREE.LineSegments(lineGeometry, new THREE.LineBasicMaterial({
		vertexColors: THREE.VertexColors,
		transparent: true
	}));

	var surfaceGeometry = new THREE.BufferGeometry();
	surfaceGeometry.setIndex(new THREE.BufferAttribute(triIndex, 1));
	surfaceGeometry.addAttribute('position', position);
	surfaceGeometry.addAttribute('color', lineGeometry.getAttribute('color'));
	surfaceGeometry.computeVertexNormals();
	surfaceGeometry.computeBoundingSphere();
	var surface = new THREE.Mesh(surfaceGeometry, new THREE.MeshLambertMaterial({
		vertexColors: THREE.VertexColors,
		side: THREE.DoubleSide,
		// Push the surface back a little so lines are not hidden by it.
		polygonOffset: true,
		polygonOffsetFactor: 1,
		polygonOffsetUnits: 1
	}));
	surface.visible = showSurface;

	var group = new THREE.Object3D();
	group.add(surface);
	group.add(lines);
	group.userData = {
		lines: lines,
		surface: surface,
		bounds: {
			halfX: (SPACING / 2) * (cols - 1),
			halfZ: (SPACING / 2) * (rows - 1),
			minY: hMin * HEIGHT_SCALE,
			maxY: hMax * HEIGHT_SCALE
		}
	};
	return group;
}

/*
 * Point the camera at the whole map, seen from the front and above.
 */
function fitCamera(bounds) {
	var halfY = (bounds.maxY - bounds.minY) / 2,
		centerY = (bounds.maxY + bounds.minY) / 2,
		radius = Math.max(1, Math.sqrt(bounds.halfX * bounds.halfX + bounds.halfZ * bounds.halfZ + halfY * halfY)),
		halfFov = camera.fov * Math.PI / 360,
		fit = Math.min(Math.tan(halfFov), Math.tan(halfFov) * camera.aspect),
		// A bounding sphere is loose for flat maps: frame those tighter,
		// tall maps (relief as big as the grid) less so.
		tall = Math.min(1, halfY / Math.max(1, bounds.halfX, bounds.halfZ)),
		// Portrait screens: the sphere's width is the limit, so keep it whole.
		tight = camera.aspect < 1 ? 1 : 0.75 + 0.35 * tall,
		dist = radius / Math.sin(Math.atan(fit)) * tight,
		dir = new THREE.Vector3(0, 0.55, 0.84).normalize();

	controls.target.set(0, centerY, 0);
	camera.position.copy(dir.multiplyScalar(dist)).add(controls.target);
	camera.near = Math.max(0.5, dist / 2000);
	camera.far = dist * 20;
	camera.updateProjectionMatrix();
	controls.maxDistance = dist * 8;
	controls.update();
	requestRender();
}

/*
 * Menu button: show or hide the filled surface (wireframe only).
 */
function toggleSurface() {
	showSurface = !showSurface;
	if (mesh)
		mesh.userData.surface.visible = showSurface;
	requestRender();
}

/*
 * Parse text and replace the scene's fdf with it.
 */
function renderText(text, label) {
	var t0 = performance.now(), map, next, t1;

	// Build the new map first: if that fails, the current one stays on screen.
	try {
		map = parseFDF(text);
		t1 = performance.now();
		// Valid input with nothing to draw clears the scene, like before.
		// (Only a failed build below keeps the current map.)
		if (map.rows === 0 || map.cols === 0) {
			deletefdf();
			setStatus('status.empty');
			return;
		}
		if (map.rows * map.cols < 2) {
			deletefdf();
			setStatus('status.tooSmall');
			return;
		}
		next = buildMesh(map);
	} catch (err) {
		setStatus('status.invalid', { error: err.message });
		if (window.console)
			console.error(err);
		return;
	}

	deletefdf();
	mesh = next;
	scene.add(mesh);
	var t2 = performance.now();
	fitCamera(mesh.userData.bounds);

	setStatus('status.done', {
		label: label,
		rows: map.rows,
		cols: map.cols,
		parse: (t1 - t0).toFixed(1),
		build: (t2 - t1).toFixed(1)
	});
	if (window.console)
		console.log('[fdf] ' + document.getElementById('fdf-status').textContent);
}

/*
 * Render button: render what is in the textarea.
 */
function renderfdf() {
	var file = document.getElementById('filefdf');
	if (file.value) {
		loadSeq++;      // the typed map wins over a map still downloading
		renderText(file.value, { key: 'status.textarea' });
	}
	else if (placeholderMsg)
		setStatus('status.already', { text: placeholderMsg });
	else
		setStatus('status.paste');
}

/*
 * Load an example map on demand. The big maps are not copied into the
 * textarea (a 2 MB textarea is slow); only a note is shown.
 */
var INLINE_LIMIT = 50000,
	loadSeq = 0;     // only the latest click may render (fetches can finish out of order)

function loadModel(name) {
	var file = document.getElementById('filefdf'),
		label = { key: 'model.' + name },
		seq = ++loadSeq,
		t0 = performance.now();
	setStatus('status.loading', { name: label });
	fetch('models/' + name + '.fdf')
		.then(function (res) {
			if (!res.ok)
				throw new Error('HTTP ' + res.status);
			return res.text();
		})
		.then(function (text) {
			if (seq !== loadSeq)
				return;
			var fetchMs = (performance.now() - t0).toFixed(0);
			if (text.length <= INLINE_LIMIT) {
				file.value = text;
				setPlaceholder(null);
			} else {
				file.value = '';
				setPlaceholder({ key: 'placeholder.big', vars: { name: name, kb: Math.round(text.length / 1024) } });
			}
			renderText(text, { key: 'status.fetched', vars: { name: label, ms: fetchMs } });
		})
		.catch(function (err) {
			if (seq !== loadSeq)
				return;
			setStatus('status.error', { name: label, error: err.message });
		});
}
