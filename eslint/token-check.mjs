/**
 * Local ESLint rule for the design-system token check (sister §4):
 * - blocks arbitrary spacing, size, radius and colour utility values;
 * - blocks raw Tailwind palette classes;
 * - blocks raw colour and px values in inline style objects;
 * - blocks raw colours in SVG presentation attributes.
 */

const PALETTE_NAMES =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';

const COLOUR_UTILITY =
  'bg|text|border(?:-[xytrblse])?|ring|ring-offset|outline|divide|fill|stroke|from|via|to|accent|caret|decoration|shadow|placeholder|inset-shadow|drop-shadow';

const PALETTE_RE = new RegExp(
  `^(?:${COLOUR_UTILITY})-(?:${PALETTE_NAMES})-\\d{2,3}(?:\\/\\d+)?$`,
);
const BLACK_WHITE_RE = new RegExp(`^(?:${COLOUR_UTILITY})-(?:black|white)(?:\\/\\d+)?$`);

const ARBITRARY_RE = /^(-?[a-z0-9-]+)-\[(.+)\](?:\/[\w.%]+)?$/i;

const SPACING_UTILITY =
  /^(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y|inset|inset-x|inset-y|start|end|top|right|bottom|left|scroll-p|scroll-px|scroll-py|scroll-pt|scroll-pr|scroll-pb|scroll-pl|scroll-ps|scroll-pe|scroll-m|scroll-mx|scroll-my|scroll-mt|scroll-mr|scroll-mb|scroll-ml|scroll-ms|scroll-me|indent|translate|translate-x|translate-y)$/;

const SIZE_UTILITY =
  /^(?:w|h|size|min-w|max-w|min-h|max-h|basis|text|leading|tracking|columns|aspect|border|border-x|border-y|border-t|border-r|border-b|border-l|border-s|border-e|outline|ring|ring-offset|stroke)$/;

const LAYOUT_SIZE_UTILITY = /^(?:w|h|size|min-w|max-w|min-h|max-h|basis)$/;

const RADIUS_UTILITY = /^rounded(?:-[a-z]+)?$/;

const COLOUR_UTILITY_RE = new RegExp(`^(?:${COLOUR_UTILITY})$`);

const COLOUR_LITERAL_RE = /#[0-9a-f]{3,8}\b|(?:rgba?|hsla?|oklch|oklab|hwb|lab|lch|color)\(/i;

const LAYOUT_ONLY_RE = /calc\(|minmax\(|clamp\(|min\(|max\(|fit-content\(|fr\b|%|auto/i;

const STYLE_PX_RE = /(?:^|[^\w-])-?(?:\d+(?:\.\d+)?|\.\d+)px\b/i;
const ZERO_PX_RE = /^-?0(?:\.0+)?px$/i;

const PURE_VAR_VALUE_RE = /^var\(\s*--[\w-]+\s*\)$/i;
const STYLE_KEYWORD_COLOUR_RE = /(?:^|[^\w-])(?:transparent|currentcolor)(?:$|[^\w-])/i;
const SVG_DISALLOWED_KEYWORD_RE = /(?:^|[^\w-])(?:transparent|currentcolor)(?:$|[^\w-])/i;

// Full CSS Colour Module Level 4 named-colour list (148 names).
const CSS_NAMED_COLOURS = `aliceblue antiquewhite aqua aquamarine azure beige bisque black
blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral
cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen
darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon
darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink
deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro
ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo
ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen
magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen
mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream
mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid
palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum
powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown
seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen
steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow
yellowgreen`.split(/\s+/);

const NAMED_COLOUR_RE = new RegExp(
  `(?<![\\w-])(?:${CSS_NAMED_COLOURS.join('|')})(?![\\w-])`,
  'i',
);

const UNITLESS_PROPERTIES = new Set([
  'animationIterationCount',
  'aspectRatio',
  'columnCount',
  'fillOpacity',
  'flex',
  'flexGrow',
  'flexShrink',
  'fontWeight',
  'gridArea',
  'gridColumn',
  'gridColumnEnd',
  'gridColumnStart',
  'gridRow',
  'gridRowEnd',
  'gridRowStart',
  'opacity',
  'order',
  'orphans',
  'scale',
  'strokeOpacity',
  'strokeWidth',
  'tabSize',
  'widows',
  'zIndex',
  'zoom',
]);

function isZeroValue(value) {
  const normalised = value.trim().replace(/_/g, ' ').toLowerCase();
  return /^[-+]?0+(?:\.0+)?(?:px|rem|em|%|pt|vh|vw|dvh|ch|ex)?$/.test(normalised);
}

function isZeroPxString(value) {
  return ZERO_PX_RE.test(value.trim());
}

function splitVariants(token) {
  const parts = [];
  let current = '';
  let depth = 0;
  for (const char of token) {
    if (char === '[' || char === '(') depth += 1;
    else if (char === ']' || char === ')') depth = Math.max(0, depth - 1);
    if (char === ':' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

function unwrapExpression(node) {
  let current = node;
  while (
    current &&
    [
      'TSAsExpression',
      'TSSatisfiesExpression',
      'TSNonNullExpression',
      'ParenthesizedExpression',
    ].includes(current.type)
  ) {
    current = current.expression;
  }
  return current;
}

function collectClassStrings(node, out) {
  const current = unwrapExpression(node);
  if (!current) return;

  switch (current.type) {
    case 'Literal':
      if (typeof current.value === 'string') {
        out.push({ node: current, value: current.value });
      }
      break;
    case 'TemplateLiteral':
      for (const quasi of current.quasis) {
        out.push({ node: quasi, value: quasi.value.cooked ?? quasi.value.raw });
      }
      for (const expression of current.expressions) {
        collectClassStrings(expression, out);
      }
      break;
    case 'JSXExpressionContainer':
      collectClassStrings(current.expression, out);
      break;
    case 'ConditionalExpression':
      collectClassStrings(current.consequent, out);
      collectClassStrings(current.alternate, out);
      break;
    case 'LogicalExpression':
      collectClassStrings(current.left, out);
      collectClassStrings(current.right, out);
      break;
    case 'BinaryExpression':
      if (current.operator === '+') {
        collectClassStrings(current.left, out);
        collectClassStrings(current.right, out);
      }
      break;
    case 'ArrayExpression':
      for (const element of current.elements) collectClassStrings(element, out);
      break;
    case 'CallExpression':
      for (const argument of current.arguments) collectClassStrings(argument, out);
      break;
    default:
      break;
  }
}

function normalisePropertyName(propertyName) {
  return propertyName.replace(/[-_\s]/g, '').toLowerCase();
}

function isColourBearingProperty(propertyName) {
  if (!propertyName) return false;
  const prop = normalisePropertyName(propertyName);

  if (prop === 'color' || prop.endsWith('color')) return true;
  if (prop === 'fill' || prop === 'stroke') return true;
  if (prop.startsWith('background')) return true;
  if (
    prop === 'boxshadow' ||
    prop === 'textshadow' ||
    prop === 'outline' ||
    prop === 'textdecoration' ||
    prop === 'columnrule'
  ) {
    return true;
  }
  if (
    prop === 'border' ||
    /^border(?:top|right|bottom|left|inline|block)(?:start|end)?$/.test(prop)
  ) {
    return true;
  }
  return false;
}

function isRawNumberProperty(propertyName) {
  const prop = normalisePropertyName(propertyName);
  if (!prop) return false;

  if (
    /^(?:padding|margin|gap|rowgap|columngap|width|height|minwidth|maxwidth|minheight|maxheight|inset|top|right|bottom|left|fontsize|lineheight|borderwidth|borderradius)$/.test(
      prop,
    )
  ) {
    return true;
  }
  if (
    /^(?:padding|margin)(?:top|right|bottom|left|inline|block)(?:start|end)?$/.test(prop)
  ) {
    return true;
  }
  if (/^inset(?:inline|block)(?:start|end)?$/.test(prop)) return true;
  if (
    /^border(?:top|right|bottom|left|inline|block)?(?:start|end)?(?:width|radius)$/.test(
      prop,
    )
  ) {
    return true;
  }
  if (/^border(?:top|bottom|left|right)(?:left|right)?radius$/.test(prop)) return true;
  return false;
}

function hasRawStyleColour(value, propertyName) {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (PURE_VAR_VALUE_RE.test(trimmed)) return false;

  const withoutVars = trimmed.replace(/var\([^)]*\)/gi, ' ');
  if (COLOUR_LITERAL_RE.test(withoutVars)) return true;
  if (!isColourBearingProperty(propertyName)) return false;
  return NAMED_COLOUR_RE.test(withoutVars) || STYLE_KEYWORD_COLOUR_RE.test(withoutVars);
}

function isRawSvgColour(value) {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (PURE_VAR_VALUE_RE.test(trimmed)) return false;

  const lower = trimmed.toLowerCase();
  if (lower === 'currentcolor' || lower === 'none') return false;

  const withoutVars = trimmed.replace(/var\([^)]*\)/gi, ' ');
  if (COLOUR_LITERAL_RE.test(withoutVars)) return true;
  if (NAMED_COLOUR_RE.test(withoutVars)) return true;
  if (SVG_DISALLOWED_KEYWORD_RE.test(withoutVars)) return true;
  return false;
}

function walkStyleValue(node, propertyName, report) {
  const current = unwrapExpression(node);
  if (!current) return;

  switch (current.type) {
    case 'Literal': {
      if (typeof current.value === 'string') {
        const value = current.value;
        if (hasRawStyleColour(value, propertyName)) {
          report(current, 'inlineStyleColour', { value, property: propertyName || 'style' });
        }
        if (STYLE_PX_RE.test(value) && !isZeroPxString(value)) {
          report(current, 'inlineStylePx', {
            value,
            property: propertyName || 'style',
          });
        }
      } else if (typeof current.value === 'number') {
        if (
          current.value !== 0 &&
          (isRawNumberProperty(propertyName) || !UNITLESS_PROPERTIES.has(propertyName))
        ) {
          report(current, 'inlineStylePx', {
            value: String(current.value),
            property: propertyName || 'style',
          });
        }
      }
      break;
    }
    case 'TemplateLiteral': {
      const quasis = current.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw);
      const joined = quasis.join('');
      if (hasRawStyleColour(joined, propertyName)) {
        report(current, 'inlineStyleColour', {
          value: joined.trim() || joined,
          property: propertyName || 'style',
        });
      }
      const hasPx = /(?:^|[^\w-])(?:\d+(?:\.\d+)?|\.\d+)?px\b/i.test(quasis.join(' '));
      if (hasPx && !(current.expressions.length === 0 && isZeroPxString(joined))) {
        report(current, 'inlineStylePx', {
          value: joined.trim() || joined,
          property: propertyName || 'style',
        });
      }
      for (const expression of current.expressions) {
        walkStyleValue(expression, propertyName, report);
      }
      break;
    }
    case 'ConditionalExpression':
      walkStyleValue(current.consequent, propertyName, report);
      walkStyleValue(current.alternate, propertyName, report);
      break;
    case 'LogicalExpression':
      walkStyleValue(current.left, propertyName, report);
      walkStyleValue(current.right, propertyName, report);
      break;
    case 'BinaryExpression':
      if (current.operator === '+') {
        walkStyleValue(current.left, propertyName, report);
        walkStyleValue(current.right, propertyName, report);
      }
      break;
    case 'JSXExpressionContainer':
      walkStyleValue(current.expression, propertyName, report);
      break;
    default:
      break;
  }
}

function walkStyleObject(objectNode, report) {
  for (const property of objectNode.properties) {
    if (property.type !== 'Property') continue;
    let propertyName = '';
    if (property.key.type === 'Identifier') propertyName = property.key.name;
    else if (property.key.type === 'Literal') propertyName = String(property.key.value);
    walkStyleValue(property.value, propertyName, report);
  }
}

function walkSvgColourValue(node, attribute, report) {
  const current = unwrapExpression(node);
  if (!current) return;

  switch (current.type) {
    case 'Literal':
      if (typeof current.value === 'string' && isRawSvgColour(current.value)) {
        report(current, 'svgColour', {
          value: current.value,
          attribute,
        });
      }
      break;
    case 'TemplateLiteral':
      for (const quasi of current.quasis) {
        const value = quasi.value.cooked ?? quasi.value.raw;
        if (isRawSvgColour(value)) {
          report(quasi, 'svgColour', { value: value.trim() || value, attribute });
        }
      }
      for (const expression of current.expressions) {
        walkSvgColourValue(expression, attribute, report);
      }
      break;
    case 'ConditionalExpression':
      walkSvgColourValue(current.consequent, attribute, report);
      walkSvgColourValue(current.alternate, attribute, report);
      break;
    case 'LogicalExpression':
      walkSvgColourValue(current.left, attribute, report);
      walkSvgColourValue(current.right, attribute, report);
      break;
    case 'BinaryExpression':
      if (current.operator === '+') {
        walkSvgColourValue(current.left, attribute, report);
        walkSvgColourValue(current.right, attribute, report);
      }
      break;
    case 'JSXExpressionContainer':
      walkSvgColourValue(current.expression, attribute, report);
      break;
    default:
      break;
  }
}

export const tokenCheckPlugin = {
  rules: {
    'no-raw-token-values': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'Enforce design-system tokens: no arbitrary spacing/size/radius/colour utilities, no raw palette classes and no raw colour or px inline styles.',
        },
        schema: [],
        messages: {
          arbitraryClass:
            'Do not use the arbitrary utility value "{{value}}"; use a design token or the named scale.',
          themeVarClass:
            'Do not use the arbitrary utility value "{{value}}"; use the Tailwind 4 theme-variable form "{{suggestion}}" or a named utility from the theme.',
          paletteClass:
            'Do not use the raw Tailwind palette class "{{value}}"; use a design token such as a theme colour.',
          inlineStyleColour:
            'Do not use the raw colour "{{value}}" on "{{property}}" in inline style; use a design token.',
          inlineStylePx:
            'Do not use a raw px value (or raw number) "{{value}}" on "{{property}}" in inline style; use a design token or a utility class.',
          svgColour:
            'Do not use the raw colour "{{value}}" on the SVG "{{attribute}}" attribute; use a design token, currentColor or none.',
        },
      },
      create(context) {
        const processedNodes = new WeakSet();
        const reported = new Set();

        function report(node, messageId, data) {
          const key = `${node.loc?.start.line}:${node.loc?.start.column}:${messageId}:${data?.value ?? ''}`;
          if (reported.has(key)) return;
          reported.add(key);
          context.report({ node, messageId, data });
        }

        function checkClassToken(token, node) {
          if (!token) return;

          const parts = splitVariants(token);
          let utility = parts[parts.length - 1];
          utility = utility.replace(/^!/, '').replace(/!$/, '');
          if (!utility) return;

          const negativeStripped = utility.startsWith('-') ? utility.slice(1) : utility;

          if (PALETTE_RE.test(negativeStripped) || BLACK_WHITE_RE.test(negativeStripped)) {
            report(node, 'paletteClass', { value: token });
            return;
          }

          if (utility.startsWith('[') && utility.endsWith(']')) {
            const inside = utility.slice(1, -1);
            if (
              !isZeroValue(inside) &&
              (COLOUR_LITERAL_RE.test(inside) || /\d(?:px|rem|em)\b/.test(inside))
            ) {
              report(node, 'arbitraryClass', { value: token });
            }
            return;
          }

          const arbitrary = utility.match(ARBITRARY_RE);
          if (!arbitrary) return;

          const base = arbitrary[1].replace(/^-/, '');
          const value = arbitrary[2];

          if (isZeroValue(value)) return;

          if (PURE_VAR_VALUE_RE.test(value.trim())) {
            const suggestion = token.replace(
              /\[var\(\s*(--[\w-]+)\s*\)\]/,
              '($1)',
            );
            report(node, 'themeVarClass', { value: token, suggestion });
            return;
          }

          if (COLOUR_LITERAL_RE.test(value)) {
            report(node, 'arbitraryClass', { value: token });
            return;
          }

          if (
            SPACING_UTILITY.test(base) ||
            RADIUS_UTILITY.test(base) ||
            COLOUR_UTILITY_RE.test(base)
          ) {
            report(node, 'arbitraryClass', { value: token });
            return;
          }

          if (SIZE_UTILITY.test(base)) {
            if (LAYOUT_SIZE_UTILITY.test(base) && LAYOUT_ONLY_RE.test(value)) return;
            report(node, 'arbitraryClass', { value: token });
          }
        }

        function checkClassString(value, node) {
          for (const token of value.split(/\s+/)) {
            checkClassToken(token, node);
          }
        }

        function checkJbTokensInString(value, node) {
          for (const token of value.split(/\s+/)) {
            if (/^(?:[-!]+)?jb:/.test(token)) {
              checkClassToken(token, node);
            }
          }
        }

        function processCollected(nodes) {
          for (const { node, value } of nodes) {
            if (processedNodes.has(node)) continue;
            processedNodes.add(node);
            checkClassString(value, node);
          }
        }

        return {
          JSXAttribute(node) {
            if (node.name.type !== 'JSXIdentifier') return;

            if (
              ['fill', 'stroke', 'stopColor', 'stop-color', 'color'].includes(
                node.name.name,
              ) &&
              node.value
            ) {
              if (node.value.type === 'Literal') {
                walkSvgColourValue(node.value, node.name.name, report);
              } else if (node.value.type === 'JSXExpressionContainer') {
                walkSvgColourValue(node.value.expression, node.name.name, report);
              }
              return;
            }

            if (
              node.name.name === 'style' &&
              node.value &&
              node.value.type === 'JSXExpressionContainer'
            ) {
              const expression = unwrapExpression(node.value.expression);
              if (expression && expression.type === 'ObjectExpression') {
                walkStyleObject(expression, report);
              }
              return;
            }

            if (node.name.name !== 'className' || !node.value) return;

            if (node.value.type === 'Literal') {
              if (typeof node.value.value === 'string') {
                processCollected([{ node: node.value, value: node.value.value }]);
              }
              return;
            }

            if (node.value.type === 'JSXExpressionContainer') {
              const collected = [];
              collectClassStrings(node.value.expression, collected);
              processCollected(collected);
            }
          },
          CallExpression(node) {
            const callee = node.callee;
            if (
              callee.type !== 'Identifier' ||
              (callee.name !== 'cn' && callee.name !== 'clsx')
            ) {
              return;
            }
            const collected = [];
            for (const argument of node.arguments) {
              collectClassStrings(argument, collected);
            }
            processCollected(collected);
          },
          Literal(node) {
            if (typeof node.value !== 'string') return;
            checkJbTokensInString(node.value, node);
          },
          TemplateLiteral(node) {
            for (const quasi of node.quasis) {
              const value = quasi.value.cooked ?? quasi.value.raw;
              checkJbTokensInString(value, quasi);
            }
          },
        };
      },
    },
  },
};

export const tokenCheckConfigs = [
  {
    files: ['components/**/*.{js,jsx,mjs,ts,tsx}', 'app/**/*.{js,jsx,mjs,ts,tsx}'],
    plugins: { 'token-check': tokenCheckPlugin },
    rules: { 'token-check/no-raw-token-values': 'error' },
  },
];
