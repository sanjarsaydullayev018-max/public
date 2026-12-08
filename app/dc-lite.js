/* dc-lite: a small runtime for the planner's single-file component format.
 *
 * The planner page (planner.dc.html) is one <x-dc> template plus one
 * <script data-dc-script> that defines `class Component extends DCLogic`.
 * The template uses {{ dotted.paths }} holes, <sc-if value>, <sc-for list as>,
 * on*="{{ handler }}" events and style-hover / style-focus / style-active
 * attributes. This file compiles that template into React elements.
 */
(function () {
  'use strict';
  const React = window.React, ReactDOM = window.ReactDOM;
  const h = React.createElement;

  /* ---------- parsing ---------- */
  const CAMEL = 'dccamel-';
  // HTML lowercases attribute names, so camelCase ones (onClick, viewBox) are encoded first
  const encodeCamel = s => s.replace(/(\s)([a-z]+[A-Z][A-Za-z0-9]*)(\s*=)/g,
    (_, sp, name, eq) => sp + CAMEL + name.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + eq);
  const decodeCamel = k => k.slice(CAMEL.length).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  // the HTML parser drops unknown elements inside <select> and tables, so those tags are renamed while parsing
  const RAW = ['select', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'caption'];
  const rawWrap = s => RAW.reduce((acc, t) => acc.replace(new RegExp('(</?)' + t + '(?=[\\s>])', 'gi'), '$1dcraw-' + t), s);
  const realTag = t => (t.startsWith('dcraw-') ? t.slice(6) : t);

  /* ---------- holes ---------- */
  const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*/;
  function resolve(vals, src) {
    const e = String(src).trim();
    if (!e) return undefined;
    if (e[0] === '!') return !resolve(vals, e.slice(1));
    const eq = e.match(/^(.*?)\s*(===|!==|==|!=)\s*(.*)$/);
    if (eq && eq[1]) {
      const a = resolve(vals, eq[1]), b = resolve(vals, eq[3]);
      return eq[2] === '===' ? a === b : eq[2] === '!==' ? a !== b : eq[2] === '==' ? a == b : a != b; // eslint-disable-line eqeqeq
    }
    if (e === 'true') return true;
    if (e === 'false') return false;
    if (e === 'null') return null;
    if (e === 'undefined') return undefined;
    if (/^-?\d+(\.\d+)?$/.test(e)) return Number(e);
    if (e.length >= 2 && (e[0] === '"' || e[0] === "'") && e[e.length - 1] === e[0]) return e.slice(1, -1);
    const head = e.match(IDENT);
    if (!head) return undefined;
    let cur = vals == null ? undefined : vals[head[0]], i = head[0].length;
    while (i < e.length) {
      if (e[i] === '.') {
        const m = e.slice(i + 1).match(IDENT) || e.slice(i + 1).match(/^\d+/);
        if (!m) return undefined;
        cur = cur == null ? undefined : cur[m[0]];
        i += 1 + m[0].length;
      } else if (e[i] === '[') {
        const j = e.indexOf(']', i);
        if (j < 0) return undefined;
        cur = cur == null ? undefined : cur[resolve(vals, e.slice(i + 1, j))];
        i = j + 1;
      } else return undefined;
    }
    return cur;
  }
  function compileValue(raw) {
    const whole = raw.match(/^\s*\{\{([\s\S]+?)\}\}\s*$/);
    if (whole) return vals => resolve(vals, whole[1]);
    if (raw.includes('{{')) {
      const parts = raw.split(/\{\{([\s\S]+?)\}\}/g);
      return vals => parts.map((p, i) => (i & 1 ? (resolve(vals, p) ?? '') : p)).join('');
    }
    return () => raw;
  }

  /* ---------- styles ---------- */
  const cssToObj = css => {
    const o = {};
    String(css).split(';').forEach(d => {
      const i = d.indexOf(':');
      if (i < 0) return;
      const p = d.slice(0, i).trim();
      if (p) o[p.startsWith('--') ? p : p.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = d.slice(i + 1).trim();
    });
    return o;
  };
  let sheet = null, nCls = 0;
  const pseudoCache = new Map();
  function pseudoClass(pseudo, css) {
    const k = pseudo + '|' + css;
    if (pseudoCache.has(k)) return pseudoCache.get(k);
    if (!sheet) { const el = document.createElement('style'); el.setAttribute('data-dc-lite', ''); document.head.appendChild(el); sheet = el.sheet; }
    const cls = 'dcp' + (nCls++).toString(36);
    // inline styles win over class rules, so the pseudo-state declarations are marked important
    const body = css.split(';').map(d => d.trim()).filter(Boolean).map(d => (/!important$/.test(d) ? d : d + ' !important')).join(';');
    try { sheet.insertRule('.' + cls + ':' + pseudo + '{' + body + '}', sheet.cssRules.length); } catch (e) { console.warn('dc-lite: bad style-' + pseudo, css); }
    pseudoCache.set(k, cls);
    return cls;
  }

  /* ---------- compile ---------- */
  const EVENTS = {};
  ['Click', 'Change', 'Input', 'Submit', 'KeyDown', 'KeyUp', 'KeyPress', 'MouseDown', 'MouseUp', 'MouseEnter', 'MouseLeave',
    'Focus', 'Blur', 'DoubleClick', 'ContextMenu', 'MouseMove', 'MouseOver', 'MouseOut', 'PointerDown', 'PointerUp', 'PointerMove',
    'PointerEnter', 'PointerLeave', 'PointerCancel', 'TouchStart', 'TouchEnd', 'TouchMove', 'TouchCancel', 'DragStart', 'DragEnd',
    'DragEnter', 'DragLeave', 'DragOver', 'Drop', 'Drag', 'Scroll', 'Wheel', 'Paste', 'Copy', 'Cut', 'TransitionEnd', 'AnimationEnd']
    .forEach(n => { EVENTS['on' + n.toLowerCase()] = 'on' + n; });
  const SVG_ATTR = { 'stroke-width': 'strokeWidth', 'stroke-linecap': 'strokeLinecap', 'stroke-linejoin': 'strokeLinejoin',
    'stroke-dasharray': 'strokeDasharray', 'stroke-dashoffset': 'strokeDashoffset', 'stroke-opacity': 'strokeOpacity',
    'fill-rule': 'fillRule', 'clip-rule': 'clipRule', 'fill-opacity': 'fillOpacity', 'stop-color': 'stopColor',
    'text-anchor': 'textAnchor', 'dominant-baseline': 'dominantBaseline', 'font-size': 'fontSize', 'font-weight': 'fontWeight' };
  const HTML_ATTR = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', readonly: 'readOnly', maxlength: 'maxLength',
    minlength: 'minLength', autocomplete: 'autoComplete', autofocus: 'autoFocus', contenteditable: 'contentEditable',
    spellcheck: 'spellCheck', enterkeyhint: 'enterKeyHint', inputmode: 'inputMode', colspan: 'colSpan', rowspan: 'rowSpan',
    crossorigin: 'crossOrigin', srcset: 'srcSet', novalidate: 'noValidate' };
  const BOOL = new Set(['disabled', 'checked', 'readOnly', 'required', 'hidden', 'multiple', 'selected', 'autoFocus', 'open', 'draggable']);

  function compileChildren(node) { return [...node.childNodes].map(compileNode).filter(Boolean); }
  function compileNode(node) {
    if (node.nodeType === 3) return compileText(node.nodeValue || '');
    if (node.nodeType !== 1) return null;
    const tag = node.localName;
    if (tag === 'sc-if') {
      const get = compileValue(node.getAttribute('value') || '');
      const kids = compileChildren(node);
      return (vals, key) => (get(vals) ? h(React.Fragment, { key }, kids.map((b, j) => b(vals, j))) : null);
    }
    if (tag === 'sc-for') {
      const get = compileValue(node.getAttribute('list') || '');
      const as = node.getAttribute('as') || 'item';
      const kids = compileChildren(node);
      return (vals, key) => {
        const list = get(vals);
        if (!Array.isArray(list)) return null;
        return h(React.Fragment, { key }, list.map((item, i) => {
          const sub = Object.assign({}, vals, { [as]: item, $index: i });
          return h(React.Fragment, { key: i }, kids.map((b, j) => b(sub, j)));
        }));
      };
    }
    if (tag === 'helmet' || tag === 'script') return null; // head content is handled by the loader
    return compileElement(node);
  }
  function compileText(txt) {
    if (!txt.includes('{{')) {
      if (!txt.trim() && !txt.includes(' ')) return null;
      return () => txt;
    }
    const parts = txt.split(/\{\{([\s\S]+?)\}\}/g);
    return (vals, key) => {
      const out = parts.map((p, i) => {
        if (!(i & 1)) return p;
        const v = resolve(vals, p);
        if (v == null || typeof v === 'boolean') return '';
        return v;
      });
      // plain text stays a string (needed inside <option> and <textarea>)
      if (out.every(x => typeof x === 'string' || typeof x === 'number')) return out.join('');
      return h(React.Fragment, { key }, ...out.map((x, i) => (React.isValidElement(x) || Array.isArray(x) ? h(React.Fragment, { key: i }, x) : String(x))));
    };
  }
  function compileElement(el) {
    const tag = realTag(el.localName);
    const isSvg = el.namespaceURI === 'http://www.w3.org/2000/svg' || tag === 'svg';
    const getters = [], pseudo = [];
    for (const { name, value } of [...el.attributes]) {
      if (name.startsWith('hint-')) continue;
      let key = name.startsWith(CAMEL) ? decodeCamel(name) : name;
      if (key.startsWith('style-')) { pseudo.push(pseudoClass(key.slice(6), value)); continue; }
      const low = key.toLowerCase();
      if (EVENTS[low]) key = EVENTS[low];
      else if (HTML_ATTR[low]) key = HTML_ATTR[low];
      else if (isSvg && SVG_ATTR[key]) key = SVG_ATTR[key];
      else if (low === 'viewbox') key = 'viewBox';
      getters.push([key, compileValue(value)]);
    }
    const kids = compileChildren(el);
    return (vals, key) => {
      const props = { key };
      for (const [k, g] of getters) {
        let v = g(vals);
        if (k === 'style') { v = typeof v === 'string' ? cssToObj(v) : v; }
        else if (k === 'value' && v === undefined) v = '';
        else if (BOOL.has(k)) v = typeof v === 'string' ? v !== 'false' : !!v;
        else if (k.startsWith('aria-') && typeof v === 'boolean') v = String(v);
        props[k] = v;
      }
      if (pseudo.length) props.className = [props.className, ...pseudo].filter(Boolean).join(' ');
      if ((tag === 'input' || tag === 'textarea' || tag === 'select') && 'value' in props && !props.onChange && !props.readOnly) props.readOnly = tag !== 'select' ? true : undefined;
      if (tag === 'select' && 'value' in props && !props.onChange) props.onChange = () => {};
      if (tag === 'input' && 'checked' in props && !props.onChange) props.onChange = () => {};
      return h(tag, props, ...kids.map((b, j) => b(vals, j)));
    };
  }

  /* ---------- logic base class ---------- */
  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; this.__host = null; }
    setState(update, cb) { if (this.__host) this.__host.__set(update, cb); }
    forceUpdate() { if (this.__host) this.__host.forceUpdate(); }
    componentDidMount() {}
    componentDidUpdate() {}
    componentWillUnmount() {}
    renderVals() { return {}; }
  }

  function makeComponent(render, Logic) {
    return class Host extends React.Component {
      constructor(props) {
        super(props);
        this.state = { v: 0, err: null };
        this.logic = new Logic(props);
        this.logic.__host = this;
      }
      static getDerivedStateFromError(e) { return { err: (e && e.message) || String(e) }; }
      componentDidCatch(e, info) { console.error('planner render error', e, info && info.componentStack); }
      __set(update, cb) {
        const prev = this.logic.state;
        const patch = typeof update === 'function' ? update(prev) : update;
        if (!patch) return;
        this.logic.state = Object.assign({}, prev, patch);
        this.setState(s => ({ v: s.v + 1 }), cb);
      }
      componentDidMount() { try { this.logic.componentDidMount(); } catch (e) { console.error(e); } }
      componentDidUpdate(pp) { this.logic.props = this.props; try { this.logic.componentDidUpdate(pp); } catch (e) { console.error(e); } }
      componentWillUnmount() { try { this.logic.componentWillUnmount(); } catch (e) { console.error(e); } }
      render() {
        if (this.state.err) {
          return h('div', { style: { padding: 24, fontFamily: 'system-ui', color: '#7d5411' } },
            h('p', null, 'Something went wrong drawing the planner: ' + this.state.err),
            h('button', { className: 'btn btn-secondary', onClick: () => location.reload() }, 'Reload'));
        }
        this.logic.props = this.props;
        const vals = Object.assign({}, this.props, this.logic.renderVals() || {});
        return h('div', { className: 'dc-host' }, render(vals));
      }
    };
  }

  /* ---------- loader ---------- */
  function parsePage(text) {
    const open = /<x-dc(?:\s[^>]*)?>/.exec(text), close = text.lastIndexOf('</x-dc>');
    if (!open || close < 0) throw new Error('planner page has no <x-dc> template');
    const tplSrc = text.slice(open.index + open[0].length, close);
    const sm = /<script[^>]*data-dc-script[^>]*>([\s\S]*?)<\/script>/.exec(text);
    if (!sm) throw new Error('planner page has no logic script');
    return { tplSrc, js: sm[1] };
  }
  function mountHead(tplSrc) {
    // <helmet> holds <style> and <link> tags meant for the document head
    const m = /<helmet>([\s\S]*?)<\/helmet>/i.exec(tplSrc);
    if (!m) return tplSrc;
    const tmp = document.createElement('template');
    tmp.innerHTML = m[1];
    tmp.content.querySelectorAll('style,link').forEach(n => document.head.appendChild(n.cloneNode(true)));
    return tplSrc.replace(m[0], '');
  }
  function compileTemplate(tplSrc) {
    const tpl = document.createElement('template');
    tpl.innerHTML = rawWrap(encodeCamel(tplSrc));
    const kids = compileChildren(tpl.content);
    return vals => kids.map((b, i) => b(vals, i));
  }
  function evalLogic(js) {
    // eslint-disable-next-line no-new-func
    const fn = new Function('DCLogic', 'React', js + '\n;return typeof Component !== "undefined" ? Component : undefined;');
    const C = fn(DCLogic, React);
    if (!C) throw new Error('planner page script defines no Component');
    return C;
  }
  async function mount(url, rootEl, props) {
    const text = await (await fetch(url, { cache: 'no-cache' })).text();
    const { tplSrc, js } = parsePage(text);
    const render = compileTemplate(mountHead(tplSrc));
    const Comp = makeComponent(render, evalLogic(js));
    ReactDOM.createRoot(rootEl).render(h(Comp, props || {}));
  }

  window.dcLite = { mount, resolve, compileTemplate, DCLogic, _parsePage: parsePage };
})();
