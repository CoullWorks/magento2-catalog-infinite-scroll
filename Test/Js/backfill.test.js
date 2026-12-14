/**
 * Behaviour tests for the "load previous products" control and the shared
 * _prependPage helper in view/frontend/web/js/scroll.js.
 *
 * Harness: Node's built-in test runner (node --test) with jsdom and jQuery
 * resolved from the environment, so the module adds no dependencies.
 *
 *   CW_JSDOM=/path/to/node_modules/jsdom CW_JQUERY=/path/to/jquery.min.js \
 *       node --test Test/Js/
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require(process.env.CW_JSDOM || 'jsdom');

const SCROLL_JS = path.join(__dirname, '../../view/frontend/web/js/scroll.js');
const JQUERY = process.env.CW_JQUERY || 'jquery';

const LIVE = '<p class="cw-infinite-scroll__live" role="status" aria-live="polite" aria-atomic="true"'
    + ' data-loading="Loading more products" data-error="Could not load more products. Please try again."'
    + ' data-previous="Load previous products" data-previous-page="Load previous products (page %1)"'
    + ' data-loaded="Loaded page %1" data-previous-error="Could not load earlier products. Please try again."></p>';

function pageHtml(page, count) {
    let items = '';

    for (let i = 1; i <= count; i++) {
        items += '<li class="item product product-item" id="p' + page + 'i' + i + '"><a href="/p' + page + 'i' + i + '.html">P' + page + '-' + i + '</a></li>';
    }

    return '<html><body><ol class="products list items product-items">' + items + '</ol></body></html>';
}

/**
 * Build a component instance on a jsdom page that starts on `page`.
 */
function setup(page, opts) {
    opts = opts || {};

    const dom = new JSDOM(
        '<!doctype html><body><div class="columns"><ol class="products list items product-items">'
        + '<li class="item product product-item" id="p' + page + 'i1"><a href="/p' + page + 'i1.html">P' + page + '-1</a></li>'
        + '<li class="item product product-item" id="p' + page + 'i2"><a href="/p' + page + 'i2.html">P' + page + '-2</a></li>'
        + '</ol>' + LIVE + '<div class="pages"><a href="?p=1">1</a></div></div></body>',
        { url: 'https://shop.test/cat.html?p=' + page, pretendToBeVisual: true }
    );
    const window = dom.window;
    const $ = require(JQUERY)(window);
    let proto;

    const define = (deps, factory) => {
        proto = factory({ extend: (o) => o }, $, () => () => '');
    };

    new Function('define', 'window', 'document', fs.readFileSync(SCROLL_JS, 'utf8'))(define, window, window.document);

    const inst = Object.create(proto);

    inst.config = Object.assign({}, proto.defaults.config, { append: '.item.product.product-item', container: '.products.list.items' });
    inst.settings = Object.assign({}, proto.defaults.settings, { updateUrl: true, backfillUp: true }, opts.settings || {});
    inst.element = window.document.querySelector('.products');
    inst.$element = $(inst.element);
    inst.$status = $(LIVE);
    inst.$live = inst.$status.filter('.cw-infinite-scroll__live');
    inst.$live = $(window.document.querySelector('.cw-infinite-scroll__live'));
    inst.baseSelector = inst.config.container;
    inst.outlayer = false;
    inst._state = { first: page, last: page, scrollY: 0 };
    inst._imagesLoaded = (nodes, cb) => cb && cb();
    inst._restored = !!opts.restored;

    // Pages the "server" can return, and a record of what was requested.
    const requested = [];

    $.ajax = (req) => {
        requested.push(req.url);

        const n = parseInt((/[?&]p=(\d+)/.exec(req.url) || [0, 1])[1], 10);

        return opts.fail ? $.Deferred().reject().promise() : $.Deferred().resolve(pageHtml(n, 2)).promise();
    };

    window.scrollTo = () => {};
    window.requestAnimationFrame = (cb) => cb();

    const scrolls = [];

    window.scrollBy = (a, b) => scrolls.push(typeof a === 'object' ? a : { left: a, top: b });

    return { dom, window, $, inst, requested, scrolls };
}

const ids = (w) => [].map.call(w.document.querySelectorAll('.item.product'), (n) => n.id);
const button = (w) => w.document.querySelector('button.cw-infinite-scroll__previous-button');

test('R1 _prependPage puts a page before the anchor and returns the inserted nodes', () => {
    const { window, $, inst } = setup(3);
    const nodes = inst._prependPage(2, pageHtml(2, 2), $(window.document.querySelector('#p3i1')));

    assert.deepStrictEqual(ids(window), ['p2i1', 'p2i2', 'p3i1', 'p3i2']);
    assert.strictEqual(nodes.length, 2);
    assert.strictEqual(nodes[0].id, 'p2i1');
});

test('R1 _prependPage called per page against one anchor keeps page order (Back/Forward style)', () => {
    const { window, $, inst } = setup(3);
    const $first = $(window.document.querySelector('#p3i1'));

    inst._prependPage(1, pageHtml(1, 2), $first);
    inst._prependPage(2, pageHtml(2, 2), $first);

    assert.deepStrictEqual(ids(window), ['p1i1', 'p1i2', 'p2i1', 'p2i2', 'p3i1', 'p3i2']);
});

test('R2 the control renders on a deep-linked entry, as a real button before the list', () => {
    const { window, inst } = setup(3);

    inst._initBackfill();

    const btn = button(window);

    assert.ok(btn, 'button rendered');
    assert.strictEqual(btn.tagName, 'BUTTON');
    assert.strictEqual(btn.getAttribute('type'), 'button');
    assert.strictEqual(btn.textContent.trim(), 'Load previous products (page 2)');
    assert.ok(btn.compareDocumentPosition(inst.element) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'before the list in DOM order');
});

test('R2 no control on page 1', () => {
    const { window, inst } = setup(1);

    inst._initBackfill();

    assert.strictEqual(button(window), null);
});

test('R2 no control when the Back/Forward restore already ran', () => {
    const { window, inst } = setup(3, { restored: true });

    inst._initBackfill();

    assert.strictEqual(button(window), null);
});

test('R2 no control when the setting is off or Update Browser URL is off', () => {
    const off = setup(3, { settings: { backfillUp: false } });
    const noUrl = setup(3, { settings: { updateUrl: false } });

    off.inst._initBackfill();
    noUrl.inst._initBackfill();

    assert.strictEqual(button(off.window), null);
    assert.strictEqual(button(noUrl.window), null);
});

test('R3 clicking loads the previous page through the same-origin ?p=N URL and prepends it', () => {
    const { window, $, inst, requested } = setup(3);

    inst._initBackfill();
    $(button(window)).trigger('click');

    assert.deepStrictEqual(requested, ['/cat.html?p=2']);
    assert.deepStrictEqual(ids(window), ['p2i1', 'p2i2', 'p3i1', 'p3i2']);
    assert.strictEqual(button(window).textContent.trim(), 'Load previous products (page 1)');
});

test('R3 the browser URL is left on the entry page', () => {
    const { window, $, inst } = setup(3);

    inst._initBackfill();
    $(button(window)).trigger('click');

    assert.strictEqual(window.location.search, '?p=3');
});

test('R4 reaching page 1 removes the control; each click loads one earlier page', () => {
    const { window, $, inst, requested } = setup(3);

    inst._initBackfill();
    $(button(window)).trigger('click');
    $(button(window)).trigger('click');

    assert.deepStrictEqual(requested, ['/cat.html?p=2', '/cat.html']);
    assert.deepStrictEqual(ids(window), ['p1i1', 'p1i2', 'p2i1', 'p2i2', 'p3i1', 'p3i2']);
    assert.strictEqual(button(window), null);
});

test('R5 scroll is restored by the inserted height, instantly, so the viewport does not jump', () => {
    const { window, $, inst, scrolls } = setup(3);
    const anchor = window.document.querySelector('#p3i1');
    let top = 120;

    // The anchor sits 120px down before the insert and 520px down after it.
    anchor.getBoundingClientRect = () => ({ top });
    inst._initBackfill();

    const realPrepend = inst._prependPage;

    inst._prependPage = function () {
        const nodes = realPrepend.apply(this, arguments);

        top = 520;

        return nodes;
    };

    $(button(window)).trigger('click');

    assert.deepStrictEqual(scrolls[0], { top: 400, left: 0, behavior: 'instant' });
});

test('R6 focus moves to the first newly inserted item without scrolling, and the load is announced', () => {
    const { window, $, inst } = setup(3);
    let options;
    const realFocus = window.HTMLElement.prototype.focus;

    window.HTMLElement.prototype.focus = function (o) {
        options = o;
        realFocus.call(this, o);
    };

    inst._initBackfill();
    $(button(window)).trigger('click');

    assert.strictEqual(window.document.activeElement.getAttribute('href'), '/p2i1.html');
    assert.deepStrictEqual(options, { preventScroll: true });
    assert.strictEqual(window.document.querySelector('.cw-infinite-scroll__live').textContent, 'Loaded page 2');
});

test('R7 the list is aria-busy during the fetch and not afterwards', () => {
    const { window, $, inst } = setup(3);
    const states = [];

    $.ajax = () => {
        states.push(inst.element.getAttribute('aria-busy'));

        return $.Deferred().resolve(pageHtml(2, 2)).promise();
    };

    inst._initBackfill();
    $(button(window)).trigger('click');

    assert.deepStrictEqual(states, ['true']);
    assert.strictEqual(inst.element.getAttribute('aria-busy'), null);
});

test('R8 a failed fetch keeps the control, clears aria-busy and announces the error', () => {
    const { window, $, inst } = setup(3, { fail: true });

    inst._initBackfill();
    $(button(window)).trigger('click');

    assert.ok(button(window), 'control still there to retry');
    assert.strictEqual(inst.element.getAttribute('aria-busy'), null);
    assert.strictEqual(window.document.querySelector('.cw-infinite-scroll__live').textContent, 'Could not load earlier products. Please try again.');
    assert.deepStrictEqual(ids(window), ['p3i1', 'p3i2']);
});

test('R9 the Back/Forward restore uses the shared helper and still rebuilds pages in order', () => {
    const { window, inst } = setup(3);
    const calls = [];
    const real = inst._prependPage;
    let finished = false;

    inst._isHistoryNavigation = () => true;
    window.sessionStorage.setItem(inst._storeKey(), JSON.stringify({ first: 1, last: 3, scrollY: 250 }));
    inst._prependPage = function (page) {
        calls.push(page);

        return real.apply(this, arguments);
    };

    inst._restoreHistory(() => {
        finished = true;
    });

    assert.deepStrictEqual(calls, [1, 2]);
    assert.deepStrictEqual(ids(window), ['p1i1', 'p1i2', 'p2i1', 'p2i2', 'p3i1', 'p3i2']);
    assert.strictEqual(inst._restored, true);
    assert.ok(finished);
});

test('R10 the server-rendered pagination links are left alone', () => {
    const { window, $, inst } = setup(3);

    inst._initBackfill();
    $(button(window)).trigger('click');

    assert.strictEqual(window.document.querySelectorAll('.pages a').length, 1);
});
