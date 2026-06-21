// Required

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const getDirectoryFonts = require('directory-fonts-complete');

// Options

const arrayOptions = [ 'foundries', 'foundriesOrder', 'formats', 'hosted' ];
const defaultOptions = {
	async: false,
	aliases: {},
	variants: {},
	custom: {},
	foundries: [ 'custom', 'hosted', 'bootstrap', 'google' ],
	formatHints: {
		otf: 'opentype',
		ttf: 'truetype'
	},
	formats: [ 'local', 'eot', 'woff2', 'woff' ],
	hosted: [],
	display: '',
	protocol: '',
	criticalFonts: [],
	preloadOutput: null,
	performanceReport: null,
	subset: {},
	fallbacks: {}
};
const initialFoundries = {
	custom: {},
	hosted: {},
	bootstrap: require('./bootstrap-fonts-complete.json'),
	google: require('google-fonts-complete')
};

// Helper Methods

function getConfiguredOptions(options) {
	for (let key in defaultOptions) {
		if (key in options) {
			if (arrayOptions.includes(key) && typeof options[key] === 'string') {
				options[key] = options[key].replace(',', ' ').split(/\s+/);
			}
		} else {
			options[key] = defaultOptions[key];
		}
	}

	return options;
}

function getFont(family, foundries, options) {
	family = options.aliases[family] || family;

	for (let foundryName of options.foundries) {
		const foundry = foundries[foundryName];
		if (foundry && family in foundry) {
			return foundry[family];
		}
	}
	return null;
}

function getFormatHint(formatHints, extension) {
	return '"' + (formatHints[extension] || extension) + '"';
}

function getMethod(name, params) {
	return name + '(' + params + ')';
}

function getQuoteless(str) {
	return str.replace(/^(['"])(.+)\1$/g, '$2');
}

function getUnicodeRange(font, userRange) {
	if (!userRange) {
		return null;
	}
	const isValidUnicodeRange = /^U\+[0-9a-fA-F\-, ]+/g.test(userRange);

	const unicodeRangeList = userRange.replace(/\s/g, '').split(',');
	const isUserUnicodeRangeExist = unicodeRangeList.every(range => range in font.unicodeRange);
	if (font.unicodeRange && !isValidUnicodeRange && isUserUnicodeRangeExist) {
		return unicodeRangeList.map(range => font.unicodeRange[range]);
	} else {
		return [ userRange.toUpperCase() ];
	}
}

function getRelativePath(cssPath, relativePath) {
	cssPath = cssPath ? path.dirname(cssPath.toString()) : '';
	relativePath = path.resolve(process.cwd(), relativePath.toString());
	return path.relative(cssPath, relativePath);
}

function getSafelyQuoted(str) {
	str = getQuoteless(str);
	return str.match(/\s/) ? '"' + str + '"' : str;
}

function splitValue(value) {
	let splittedValue = value.split(' ');

	if (splittedValue.length) {
		if (!splittedValue[1] || ![ 'normal', 'italic' ].includes(splittedValue[1])) {
			splittedValue.splice(1, 0, 'normal');
		}

		return {
			weight: splittedValue[0],
			style: splittedValue[1],
			stretch: splittedValue[2] || ''
		};
	}
}

function removeTrailingSlash(url) {
	return url.replace(/\/$/, '');
}

function generateFont(postcss, node, family, fontFaceRules, options, defaultOptions) {
	// set the sources array
	let sources = [],
	formats = options.formats || defaultOptions.formats;

	// for each format
	formats.forEach((format) => {
		// if the format is local
		if (format === 'local' && options.urls.local) {
			// for each local font
			options.urls.local.forEach(local => {
				// set the source as the local font
				const localSource = getMethod('local', getSafelyQuoted(local));
				// add the source to the sources array
				sources.push(localSource);
			});
		} else if (options.urls.url) {
			let url = options.urls.url[format];
			// conditionally return early if no url is available
			if (!url) return;

			// change the font url protocol
			url = url.replace(/^https?:/, defaultOptions.protocol);

			// add the IE hack
			if (format === 'eot') {
				url += '?#';
			}

			// set the format hint and set the source as the url and format hint
			const formatHint = getFormatHint(defaultOptions.formatHints, format);
			const source = getMethod('url', url) + ' ' + getMethod('format', formatHint);
			sources.push(source);
		}
	});

	// if the sources array is filled
	if (sources.length) {
		// create a font face rule
		let fontFaceRule = postcss.atRule({
			name: 'font-face',
			source: node.source
		});

		fontFaceRule.append(
			// append a font-family declaration
			postcss.decl({
				prop: 'font-family',
				value: getSafelyQuoted(family),
				source: node.source
			}),
			// append a font-style declaration
			postcss.decl({
				prop: 'font-style',
				value: options.style,
				source: node.source
			}),
			// append a font-weight declaration
			postcss.decl({
				prop: 'font-weight',
				value: options.weight,
				source: node.source
			}),
			// append a src declaration
			postcss.decl({
				prop: 'src',
				value: sources.join(','),
				source: node.source
			})
		);

		// append a font-stretch declaration
		if (options.stretch) {
			fontFaceRule.append(
				postcss.decl({
					prop: 'font-stretch',
					value: options.stretch,
					source: node.source
				})
			);
		}

		// append a font-display declaration
		if (options.display) {
			fontFaceRule.append(
				postcss.decl({
					prop: 'font-display',
					value: options.display,
					source: node.source
				})
			);
		}

		// append an unicode-range declaration
		if (options.ranges) {
			options.ranges.forEach(range => {
				fontFaceRules.push(
					fontFaceRule.clone().append(
						postcss.decl({
							prop: 'unicode-range',
							value: range,
							source: node.source
						})
					)
				);
			});
		} else {
			fontFaceRules.push(fontFaceRule);
		}
	}

	return fontFaceRules;
}

// Preload & Performance Report Helpers

function extractFontUrls(srcValue) {
	const urls = [];
	const urlRegex = /url\(([^)]+)\)/g;
	const formatRegex = /format\("?([^")]+)"?\)/g;
	let urlMatch;
	let formatMatch;
	const srcParts = srcValue.split(',');

	srcParts.forEach(part => {
		const urlExec = /url\(([^)]+)\)/.exec(part);
		const formatExec = /format\("?([^")]+)"?\)/.exec(part);
		if (urlExec) {
			let url = urlExec[1].replace(/^['"]|['"]$/g, '').replace(/\?#$/, '');
			const format = formatExec ? formatExec[1] : '';
			urls.push({ url, format });
		}
	});

	return urls;
}

function isCriticalFont(family, weight, style, criticalFonts) {
	if (!criticalFonts || !criticalFonts.length) return false;

	const cleanFamily = getQuoteless(family);

	return criticalFonts.some(crit => {
		if (typeof crit === 'string') {
			return crit === cleanFamily;
		}
		if (crit && typeof crit === 'object') {
			const critFamily = getQuoteless(crit.family || '');
			if (critFamily !== cleanFamily) return false;
			if (crit.weight && crit.weight !== weight) return false;
			if (crit.style && crit.style !== style) return false;
			return true;
		}
		return false;
	});
}

function escapeHtmlAttr(str) {
	return String(str)
		.replace(/&/g, '&amp;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function generatePreloadLinks(fontFaces, criticalFonts) {
	const links = [];
	const seen = new Set();

	fontFaces.forEach(ff => {
		const cleanFamily = getQuoteless(ff.family);
		if (!isCriticalFont(ff.family, ff.weight, ff.style, criticalFonts)) return;

		const urls = extractFontUrls(ff.src);
		urls.forEach(({ url, format }) => {
			if (!url || url.startsWith('local(')) return;
			const key = `${cleanFamily}-${ff.weight}-${ff.style}-${format}`;
			if (seen.has(key)) return;
			seen.add(key);

			const safeUrl = escapeHtmlAttr(url);
			const safeFormat = escapeHtmlAttr(format);
			const asAttr = safeFormat === 'woff2' || safeFormat === 'woff' || safeFormat === 'ttf' || safeFormat === 'otf'
				? ' as="font" type="font/' + safeFormat + '" crossorigin'
				: ' as="font" crossorigin';
			links.push(`<link rel="preload" href="${safeUrl}"${asAttr}>`);
		});
	});

	return links;
}

function estimateFontSize(format) {
	const sizeMap = {
		'woff2': 25000,
		'woff': 40000,
		'ttf': 80000,
		'otf': 80000,
		'eot': 80000,
		'svg': 120000,
		'truetype': 80000,
		'opentype': 80000
	};
	return sizeMap[format] || 50000;
}

function formatBytes(bytes) {
	if (bytes < 1024) return bytes + ' B';
	if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(2) + ' KB';
	return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function generatePerformanceReport(fontFaces) {
	const report = [];

	fontFaces.forEach(ff => {
		const family = getQuoteless(ff.family);
		const urls = extractFontUrls(ff.src);
		urls.forEach(({ url, format }) => {
			if (!url || url.startsWith('local(')) return;
			const estimatedSize = estimateFontSize(format);
			const uncompressedSize = format === 'woff2'
				? estimatedSize * 3.2
				: format === 'woff'
					? estimatedSize * 2
					: estimatedSize;

			report.push({
				fontFamily: family,
				weight: ff.weight,
				style: ff.style,
				format: format,
				url: url,
				estimatedSize: estimatedSize,
				estimatedSizeFormatted: formatBytes(estimatedSize),
				uncompressedSize: Math.round(uncompressedSize),
				uncompressedSizeFormatted: formatBytes(Math.round(uncompressedSize))
			});
		});
	});

	return report;
}

function formatReportAsTable(report) {
	const headers = [ 'Font Family', 'Weight', 'Style', 'Format', 'Est. Size', 'Uncompressed' ];
	const rows = report.map(r => [
		r.fontFamily,
		r.weight,
		r.style,
		r.format,
		r.estimatedSizeFormatted,
		r.uncompressedSizeFormatted
	]);

	const colWidths = headers.map((h, i) => {
		return Math.max(h.length, ...rows.map(r => String(r[i]).length));
	});

	const separator = '+' + colWidths.map(w => '-'.repeat(w + 2)).join('+') + '+';
	const headerRow = '| ' + headers.map((h, i) => h.padEnd(colWidths[i])).join(' | ') + ' |';
	const dataRows = rows.map(r => '| ' + r.map((v, i) => String(v).padEnd(colWidths[i])).join(' | ') + ' |');

	const totalSize = report.reduce((sum, r) => sum + r.estimatedSize, 0);
	const totalRow = '| ' + [ 'TOTAL', '', '', '', formatBytes(totalSize), formatBytes(Math.round(report.reduce((sum, r) => sum + r.uncompressedSize, 0))) ]
		.map((v, i) => String(v).padEnd(colWidths[i])).join(' | ') + ' |';

	return [ separator, headerRow, separator, ...dataRows, separator, totalRow, separator ].join('\n');
}

function writePerformanceReport(report, config) {
	if (!config) return;

	const format = typeof config === 'string' ? config : (config.format || 'json');
	const output = typeof config === 'object' ? config.output : null;
	let content;

	if (format === 'table') {
		content = formatReportAsTable(report);
	} else {
		content = JSON.stringify(report, null, 2);
	}

	if (output) {
		const outputPath = path.resolve(process.cwd(), output);
		fs.mkdirSync(path.dirname(outputPath), { recursive: true });
		fs.writeFileSync(outputPath, content, 'utf8');
	}

	return content;
}

function writePreloadLinks(links, config) {
	if (!config || !links.length) return;

	const html = '<!DOCTYPE html>\n<html>\n<head>\n' + links.map(l => '  ' + l).join('\n') + '\n</head>\n</html>';

	if (typeof config === 'string') {
		const outputPath = path.resolve(process.cwd(), config);
		fs.mkdirSync(path.dirname(outputPath), { recursive: true });
		fs.writeFileSync(outputPath, html, 'utf8');
	} else if (typeof config === 'object' && config.output) {
		const outputPath = path.resolve(process.cwd(), config.output);
		fs.mkdirSync(path.dirname(outputPath), { recursive: true });
		fs.writeFileSync(outputPath, html, 'utf8');
	}

	return html;
}

// Font Subset Helpers

function getSubsetConfig(family, weight, style, subsetConfig) {
	if (!subsetConfig) return null;

	const cleanFamily = getQuoteless(family);

	const famConfig = subsetConfig[family] || subsetConfig[cleanFamily];
	if (!famConfig) return null;

	const key = weight + (style !== 'normal' ? ' ' + style : '');
	const weightOnlyKey = weight;
	const styleOnlyKey = style;
	const allKey = '*';

	if (famConfig[key]) return famConfig[key];
	if (famConfig[weightOnlyKey]) return famConfig[weightOnlyKey];
	if (famConfig[styleOnlyKey]) return famConfig[styleOnlyKey];
	if (famConfig[allKey]) return famConfig[allKey];

	return null;
}

function buildGoogleFontsSubsetUrl(originalUrl, unicodeRange) {
	if (!originalUrl || !originalUrl.includes('fonts.gstatic.com')) return originalUrl;
	if (!unicodeRange) return originalUrl;

	return originalUrl;
}

function downloadFile(url, destPath, redirectCount) {
	redirectCount = redirectCount || 0;
	if (redirectCount > 5) {
		return Promise.reject(new Error('Too many redirects (max 5)'));
	}
	return new Promise((resolve, reject) => {
		const protocol = url.startsWith('https:') ? https : http;
		const fullUrl = url.startsWith('//') ? 'https:' + url : url;

		protocol.get(fullUrl, (response) => {
			if (response.statusCode === 301 || response.statusCode === 302) {
				const newUrl = response.headers.location;
				response.resume();
				return downloadFile(newUrl, destPath, redirectCount + 1).then(resolve).catch(reject);
			}
			if (response.statusCode !== 200) {
				response.resume();
				return reject(new Error('Failed to download: HTTP ' + response.statusCode + ' for ' + fullUrl));
			}

			fs.mkdirSync(path.dirname(destPath), { recursive: true });
			const fileStream = fs.createWriteStream(destPath);
			response.pipe(fileStream);

			fileStream.on('finish', () => {
				fileStream.close();
				resolve(destPath);
			});
		}).on('error', reject);
	});
}

async function processSubsetFonts(fontFaces, subsetConfig, hostedDir, result) {
	const processedFaces = [];

	for (const ff of fontFaces) {
		const cleanFamily = getQuoteless(ff.family);
		const subset = getSubsetConfig(ff.family, ff.weight, ff.style, subsetConfig);

		if (!subset || !subset.unicodeRange) {
			processedFaces.push(ff);
			continue;
		}

		const urls = extractFontUrls(ff.src);
		const newUrls = [];
		let downloadFailed = false;

		for (const { url, format } of urls) {
			if (!url || url.startsWith('local(')) {
				newUrls.push({ url, format, isLocal: true });
				continue;
			}

			const safeFamily = cleanFamily.replace(/[^a-zA-Z0-9]/g, '_');
			const fileName = `${safeFamily}-${ff.weight}-${ff.style}-${subset.unicodeRange.replace(/[^a-zA-Z0-9,+\-]/g, '_')}.${format.replace(/"/g, '')}`;
			const destPath = path.resolve(process.cwd(), hostedDir, fileName);
			const relativeUrl = (hostedDir.replace(/\\/g, '/').replace(/^\.?\//, '')) + '/' + fileName;

			try {
				if (!fs.existsSync(destPath)) {
					await downloadFile(url, destPath);
				}
				newUrls.push({ url: relativeUrl, format, isLocal: false });
			} catch (err) {
				downloadFailed = true;
				const warningMsg = `postcss-font-magician: Failed to download font "${cleanFamily}" (${ff.weight} ${ff.style}) from ${url}: ${err.message}. Using remote CDN URL as fallback.`;
				if (result && result.warn) {
					result.warn(warningMsg);
				}
				if (typeof console !== 'undefined' && console.warn) {
					console.warn('[postcss-font-magician] ' + warningMsg);
				}
				if (result && result.messages) {
					result.messages.push({
						type: 'warning',
						plugin: 'postcss-font-magician',
						text: warningMsg,
						font: {
							family: cleanFamily,
							weight: ff.weight,
							style: ff.style,
							url: url,
							error: err.message
						}
					});
				}
				newUrls.push({ url, format, isLocal: false });
			}
		}

		const formatHints = defaultOptions.formatHints;
		const newSrc = newUrls.map(({ url, format, isLocal }) => {
			if (isLocal) {
				return 'local(' + url.replace(/^local\(/, '').replace(/\)$/, '') + ')';
			}
			const formatHint = '"' + (formatHints[format] || format) + '"';
			return 'url(' + url + ') format(' + formatHint + ')';
		}).join(',');

		processedFaces.push({
			...ff,
			src: newSrc,
			_subsetted: true,
			_unicodeRange: subset.unicodeRange,
			_downloadFailed: downloadFailed
		});
	}

	return processedFaces;
}

// Font Fallback Helpers

function getFallbackConfig(family, fallbacksConfig) {
	if (!fallbacksConfig) return null;

	const cleanFamily = getQuoteless(family);

	if (fallbacksConfig[family]) return fallbacksConfig[family];
	if (fallbacksConfig[cleanFamily]) return fallbacksConfig[cleanFamily];

	for (const key in fallbacksConfig) {
		if (key === '*') return fallbacksConfig[key];
	}

	return null;
}

function generateFallbackCSS(postcss, fontFaces, fallbacksConfig) {
	const nodes = [];
	const processedFamilies = new Set();

	fontFaces.forEach(ff => {
		const cleanFamily = getQuoteless(ff.family);
		const fallback = getFallbackConfig(ff.family, fallbacksConfig);
		if (!fallback) return;

		const safeFamily = cleanFamily.replace(/[^a-zA-Z0-9-]/g, '-').toLowerCase();
		if (processedFamilies.has(safeFamily)) return;
		processedFamilies.add(safeFamily);

		const fallbackChain = fallback.chain || [ 'sans-serif' ];
		const fallbackString = fallbackChain.map(f => f.includes(' ') ? '"' + f + '"' : f).join(', ');
		const fontFamilyActive = '"' + cleanFamily + '", ' + fallbackString;

		const classRules = [
			{ className: `font-${safeFamily}-inactive`, fontFamily: fallbackString },
			{ className: `font-${safeFamily}-loading`, fontFamily: fallbackString },
			{ className: `font-${safeFamily}-active`, fontFamily: fontFamilyActive },
			{ className: `font-${safeFamily}-failed`, fontFamily: fallbackString }
		];

		classRules.forEach(({ className, fontFamily }) => {
			const rule = postcss.rule({ selector: '.' + className });
			rule.append(postcss.decl({ prop: 'font-family', value: fontFamily }));
			nodes.push(rule);
		});

		const cssVarRules = [
			{ selector: ':root', value: '"inactive"' },
			{ selector: `.font-${safeFamily}-loading`, value: '"loading"' },
			{ selector: `.font-${safeFamily}-active`, value: '"active"' },
			{ selector: `.font-${safeFamily}-failed`, value: '"failed"' }
		];

		cssVarRules.forEach(({ selector, value }) => {
			const rule = postcss.rule({ selector: selector });
			rule.append(postcss.decl({ prop: `--font-${safeFamily}-status`, value: value }));
			nodes.push(rule);
		});
	});

	return nodes;
}

function buildAsyncLoaderWithFallbacks(fontFaces, fallbacksConfig) {
	const fontsWithConfig = fontFaces.map(ff => {
		const cleanFamily = getQuoteless(ff.family);
		const fallback = getFallbackConfig(ff.family, fallbacksConfig);
		return {
			family: cleanFamily,
			weight: ff.weight,
			style: ff.style,
			src: ff.src,
			fallback: fallback ? {
				chain: fallback.chain || [ 'sans-serif' ],
				timeout: fallback.timeout || 3000,
				onFailure: fallback.onFailure || 'swap'
			} : null
		};
	});

	return fontsWithConfig;
}

// CSS Methods

function getValueByDeclaration(rule, property) {
	for (const declaration of rule.nodes) {
		if (declaration.prop === property) {
			return declaration.value;
		}
	}

	return '';
}

function getFirstFontFamily(list, decl) {
	return getQuoteless(
		list.space(
			list.comma(decl.value)[0]
		).slice(-1)[0]
	);
}

function getFontFaceRules(postcss, node, family, foundries, options) {
	let fontFaceRules = [];
	const font = getFont(family, foundries, options);

	const variants = options.variants;

	// conditionally return early if no font is found
	if (!font) {
		return fontFaceRules;
	}

	if (variants && variants[family] && !options.hosted.length) {
		Object.keys(variants[family]).forEach(key => {
			const variant = variants[family][key];
			const { weight, style, stretch } = splitValue(key);

			const formats = variant[0]
				? variant[0].replace(/\W+/g, ' ').split(' ')
				: options.formats;

			const ranges = getUnicodeRange(font, variant[1]);
			const googleWeights = font.variants[style];

			if (googleWeights && googleWeights[weight]) {
				fontFaceRules = generateFont(
					postcss,
					node,
					family,
					fontFaceRules,
					{
						style,
						urls: googleWeights[weight],
						weight,
						formats,
						ranges,
						stretch,
						display: options.display
					},
					options
				);
			}
		});
	} else {
		// for each font style
		Object.keys(font.variants).forEach(style => {
			// set the font weights
			const weights = font.variants[style];
			// for each font weight
			Object.keys(weights).forEach(weight => {
				const urls = weights[weight];
				fontFaceRules = generateFont(
					postcss,
					node,
					family,
					fontFaceRules,
					{
						style,
						urls,
						weight,
						formats: null,
						ranges: null,
						stretch: null,
						display: options.display
					},
					options
				);
			});
		});
	}

	return fontFaceRules;
}

function isRuleIgnored(rule) {
	let previous = rule.prev();

	if (
		previous &&
		previous.type === 'comment' &&
		/(!\s*)?font-magician:\s*ignore(-|\s+)next/i.test(previous.text)
	) {
		return true;
	}

	return false;
}

function prepend(root, nodes) {
	for (let i = 0; i < root.nodes.length; i++) {
		const child = root.nodes[i];

		if ('nodes' in child) {
			child.before(nodes);
			return;
		}
	}

	root.prepend(nodes);
}

function plugin(initialOptions) {
	const options = getConfiguredOptions(initialOptions || {});
	const foundries = {
		...initialFoundries,
		custom: options.custom
	};

	return {
		postcssPlugin: 'postcss-font-magician',
		Once(root, { result, postcss, list }) {
			let fontFamiliesDeclared = {};
			let hostedOption = options.hosted;
			const subsetHostedDir = options.subset && options.subset._outputDir
				? options.subset._outputDir
				: './fonts-subsetted';
			const hasSubset = options.subset && Object.keys(options.subset).length > 0;
			const hasFallbacks = options.fallbacks && Object.keys(options.fallbacks).length > 0;
			const hasCritical = options.criticalFonts && options.criticalFonts.length > 0;
			const hasReport = !!options.performanceReport;
			const hasNewFeatures = hasSubset || hasFallbacks || hasCritical || hasReport || options.async;

			if (hostedOption.length) {
				options.foundries = [
					'hosted',
					...options.foundries.filter(f => f !== 'hosted')
				];

				if (typeof hostedOption === 'string') {
					hostedOption = hostedOption.split();
				}

				const relativePath = removeTrailingSlash(hostedOption[0]);

				const relativeFontPath = root.source.input.file
				? getRelativePath(root.source.input.file, relativePath.toString())
				: null;

				const customFontPath = hostedOption[1]
				? removeTrailingSlash(hostedOption[1])
				: relativeFontPath;

				foundries.hosted = getDirectoryFonts(relativePath, customFontPath, true);
			} else {
				delete foundries.hosted;
			}

			root.walkAtRules('font-face', rule => {
				rule.walkDecls('font-family', decl => {
					const family = getQuoteless(decl.value);
					fontFamiliesDeclared[family] = true;
				});
			});

			root.walkDecls(/^font(-family)?$/, decl => {
				const family = getFirstFontFamily(list, decl);

				if (!fontFamiliesDeclared[family] && !isRuleIgnored(decl)) {
					fontFamiliesDeclared[family] = true;

					const fontFaceRules = getFontFaceRules(postcss, decl, family, foundries, options);

					if (fontFaceRules.length) {
						prepend(root, fontFaceRules);
					}
				}
			});

			if (!hasNewFeatures) {
				return;
			}

			function processAfter() {
				let allFontFaces = [];
				root.walkAtRules('font-face', rule => {
					allFontFaces.push({
						family: getValueByDeclaration(rule, 'font-family'),
						weight: getValueByDeclaration(rule, 'font-weight'),
						style: getValueByDeclaration(rule, 'font-style'),
						src: getValueByDeclaration(rule, 'src'),
						_node: rule
					});
				});

				function afterSubsetProcess(processedFaces) {
					if (processedFaces) {
						processedFaces.forEach((pf, idx) => {
							if (pf._subsetted && allFontFaces[idx]._node) {
								const node = allFontFaces[idx]._node;
								node.walkDecls('src', decl => {
									decl.value = pf.src;
								});
								if (pf._unicodeRange) {
									let hasUnicodeRange = false;
									node.walkDecls('unicode-range', () => {
										hasUnicodeRange = true;
									});
									if (!hasUnicodeRange) {
										node.append(postcss.decl({
											prop: 'unicode-range',
											value: pf._unicodeRange
										}));
									}
								}
							}
						});

						allFontFaces = processedFaces.map(pf => ({
							family: pf.family,
							weight: pf.weight,
							style: pf.style,
							src: pf.src
						}));
					}

					if (hasCritical) {
						const preloadLinks = generatePreloadLinks(allFontFaces, options.criticalFonts);
						result.messages.push({
							type: 'preload-links',
							plugin: 'postcss-font-magician',
							links: preloadLinks
						});
						writePreloadLinks(preloadLinks, options.preloadOutput);
					}

					if (hasReport) {
						const report = generatePerformanceReport(allFontFaces);
						const reportContent = writePerformanceReport(report, options.performanceReport);
						result.messages.push({
							type: 'performance-report',
							plugin: 'postcss-font-magician',
							report: report,
							content: reportContent
						});
					}

					if (hasFallbacks) {
						const fallbackNodes = generateFallbackCSS(postcss, allFontFaces, options.fallbacks);
						if (fallbackNodes.length) {
							fallbackNodes.forEach(node => {
								root.append(node);
							});
						}
					}

					if (options.async) {
						let fontFaces = [];

						root.walkAtRules('font-face', rule => {
							fontFaces.push({
								family: getValueByDeclaration(rule, 'font-family'),
								weight: getValueByDeclaration(rule, 'font-weight'),
								style: getValueByDeclaration(rule, 'font-style'),
								src: getValueByDeclaration(rule, 'src')
							});
							rule.remove();
						});

						if (fontFaces.length) {
							const asyncPath = path.resolve(process.cwd(), options.async);
							const fontsWithFallbacks = buildAsyncLoaderWithFallbacks(fontFaces, options.fallbacks);

							const asyncJs =
							'(function(){' +
							fs.readFileSync(path.resolve(__dirname, 'loader.min.js'), 'utf8') +
							'loadFonts(' +
							JSON.stringify(fontsWithFallbacks) +
							')' +
							'})()';

							fs.writeFileSync(asyncPath, asyncJs);
						}
					}
				}

				if (hasSubset) {
					return processSubsetFonts(allFontFaces, options.subset, subsetHostedDir, result).then(afterSubsetProcess);
				} else {
					afterSubsetProcess(null);
					return undefined;
				}
			}

			return processAfter();
		}
	};
}

plugin.postcss = true;

// set plugin
module.exports = plugin;
