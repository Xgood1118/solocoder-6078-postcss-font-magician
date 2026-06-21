function getSafeFamilyName(family) {
	return family.replace(/[^a-zA-Z0-9-]/g, '-').toLowerCase();
}

function setFontStatus(family, status) {
	var safeName = getSafeFamilyName(family);
	var html = document.documentElement;
	var states = ['inactive', 'loading', 'active', 'failed'];

	states.forEach(function (s) {
		var cls = 'font-' + safeName + '-' + s;
		if (html.classList) {
			html.classList.remove(cls);
		} else {
			html.className = html.className.replace(
				new RegExp('(^|\\b)' + cls.split(' ').join('|') + '(\\b|$)', 'gi'),
				' '
			);
		}
	});

	var addCls = 'font-' + safeName + '-' + status;
	if (html.classList) {
		html.classList.add(addCls);
	} else {
		html.className += ' ' + addCls;
	}

	try {
		document.documentElement.style.setProperty('--font-' + safeName + '-status', '"' + status + '"');
	} catch (e) {}
}

function insertFontFaceRule(inlineStyle) {
	var head = document.head || document.getElementsByTagName('head')[0];
	var style = head.appendChild(document.createElement('style'));
	return style.appendChild(
		document.createTextNode('@font-face{' + inlineStyle + '}')
	);
}

function insertFontFaceDetector(inlineStyle, family, fallback) {
	var inlineStyle = inlineStyle.concat(detectorStyle);
	var detectBlock = document.createElement('font-detection');
	detectBlock.appendChild(document.createTextNode(detectorText));
	inlineStyle[0] = 'font-family:' + fallback;
	detectBlock.setAttribute('style', inlineStyle.join(';'));
	document.body.appendChild(detectBlock);
	var returnValue = {
		element: detectBlock,
		width: detectBlock.offsetWidth,
		height: detectBlock.offsetHeight
	};
	inlineStyle[0] = 'font-family:' + family + ',' + fallback;
	detectBlock.setAttribute('style', inlineStyle.join(';'));
	return returnValue;
}

function loadFont(family, weight, style, src, fallbackConfig) {
	var fallback = fallbackConfig && fallbackConfig.chain ? fallbackConfig.chain[fallbackConfig.chain.length - 1] : 'serif';
	var timeout = fallbackConfig && fallbackConfig.timeout ? fallbackConfig.timeout : 3000;
	var onFailure = fallbackConfig && fallbackConfig.onFailure ? fallbackConfig.onFailure : 'swap';
	var timedOut = false;
	var failed = false;

	setFontStatus(family, 'loading');

	var familyGenerated = family + Math.floor(Math.random() * 99999999);
	var inlineStyle = [
		'font-family:' + family,
		'font-style:' + style,
		'font-weight:' + weight
	];

	var styleText = insertFontFaceRule(
		inlineStyle.concat('src:' + src).join(';')
	);

	var timeoutTimer = setTimeout(function () {
		timedOut = true;
		if (onFailure === 'hide') {
			setFontStatus(family, 'failed');
		} else {
			setFontStatus(family, 'active');
		}
		try {
			if (document.body && detectors) {
				if (detectors.monospace && detectors.monospace.element && detectors.monospace.element.parentNode) {
					document.body.removeChild(detectors.monospace.element);
				}
				if (detectors.sansserif && detectors.sansserif.element && detectors.sansserif.element.parentNode) {
					document.body.removeChild(detectors.sansserif.element);
				}
				if (detectors.serif && detectors.serif.element && detectors.serif.element.parentNode) {
					document.body.removeChild(detectors.serif.element);
				}
			}
		} catch (e) {}
	}, timeout);

	var detectors;

	function onready() {
		if (document.readyState === 'complete') {
			detectors = {
				monospace: insertFontFaceDetector(inlineStyle, family, 'monospace'),
				sansserif: insertFontFaceDetector(inlineStyle, family, 'sans-serif'),
				serif: insertFontFaceDetector(inlineStyle, family, 'serif')
			};

			function checkFont() {
				if (timedOut || failed) return;
				if (
					detectors.monospace.width === detectors.monospace.element.offsetWidth &&
					detectors.monospace.height === detectors.monospace.element.offsetHeight &&
					detectors.sansserif.width === detectors.sansserif.element.offsetWidth &&
					detectors.sansserif.height === detectors.sansserif.element.offsetHeight &&
					detectors.serif.width === detectors.serif.element.offsetWidth &&
					detectors.serif.height === detectors.serif.element.offsetHeight
				) {
					setImmediate(checkFont);
				} else {
					clearTimeout(timeoutTimer);
					try {
						document.body.removeChild(detectors.monospace.element);
						document.body.removeChild(detectors.sansserif.element);
						document.body.removeChild(detectors.serif.element);
					} catch (e) {}
					styleText.nodeValue = styleText.nodeValue.replace(familyGenerated, family);
					setFontStatus(family, 'active');
				}
			}

			checkFont();
		} else setImmediate(onready);
	}

	onready();
}

function loadFonts(fonts) {
	var font;
	var index = -1;
	while (font = fonts[++index]) {
		loadFont(
			font.family,
			font.weight,
			font.style,
			font.src,
			font.fallback || null
		);
	}
}

var detectorStyle = [
	'clip:rect(0 0 0 0)',
	'overflow: hidden',
	'position: absolute'
];

var detectorText = 'AxmTYklsjo190QW';

var setImmediate = window.requestAnimationFrame || window.setTimeout;
