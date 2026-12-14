/**
 * Behaviour tests for the bidirectional infinite scroll in
 * view/frontend/web/js/scroll.js: scrolling up near the top loads and prepends
 * the previous page (no button, no click), the address bar follows the page in
 * both directions, the viewport is anchored on prepend, and the Back/Forward
 * restore and the server-rendered pager are left intact.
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

// The live region as scroll.phtml renders it: one announce template for each
// state the component speaks (loading, error, and the page it has moved to).
const LIVE = '<p class="cw-infinite-scroll__live" role="status" aria-live="polite" aria-atomic="true"'
    + ' data-loading="Loading more products" data-error="Could not load more products. Please try again."'
    + ' data-page="Page %1"></p>';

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
        { url: opts.url || ('https://shop.test/cat.html?p=' + page), pretendToBeVisual: true }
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
    inst.settings = Object.assign({}, proto.defaults.settings, { updateUrl: true, bidirectional: true }, opts.settings || {});
    inst.element = window.document.querySelector('.products');
    inst.$element = $(inst.element);
    inst.$status = $(LIVE);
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
const previousButton = (w) => w.document.querySelector('button.cw-infinite-scroll__previous-button');

test('R1 the "load previous products" button API is gone from scroll.js', () => {
    const src = fs.readFileSync(SCROLL_JS, 'utf8');
    const { inst } = setup(3);

    // No button helper, no button markup, no old setting name anywhere.
    assert.strictEqual(typeof inst._initBackfill, 'undefined', 'no _initBackfill method');
    assert.ok(!/previous-button/.test(src), 'no previous-button class');
    assert.ok(!/backfillUp|allow_earlier/.test(src), 'no backfillUp / allow_earlier setting');
    assert.ok(!/data-previous/.test(src), 'no data-previous announce attributes');
});

test('R1 _prependPage puts a page before the anchor and returns the inserted nodes', () => {
    const { window, $, inst } = setup(3);
    const nodes = inst._prependPage(2, pageHtml(2, 2), $(window.document.querySelector('#p3i1')));

    assert.deepStrictEqual(ids(window), ['p2i1', 'p2i2', 'p3i1', 'p3i2']);
    assert.strictEqual(nodes.length, 2);
    assert.strictEqual(nodes[0].id, 'p2i1');
});

test('R2 scrolling up near the top auto-loads the previous page and prepends it, no click', () => {
    const { window, inst, requested } = setup(3);

    inst._firstPage = 3;
    inst._lastPage = 3;

    // In jsdom the first item's top is 0, which is within the threshold of the
    // viewport top, so the scroll-up handler fires on its own.
    inst._maybeLoadPrevious();

    assert.deepStrictEqual(requested, ['/cat.html?p=2'], 'fetched page 2 over the same-origin ?p= URL');
    assert.deepStrictEqual(ids(window), ['p2i1', 'p2i2', 'p3i1', 'p3i2'], 'page 2 prepended in front of page 3');
    assert.strictEqual(inst._firstPage, 2, 'first page on screen is now 2');
    assert.strictEqual(previousButton(window), null, 'no button is ever rendered');
});

test('R2 one scroll-up gesture loads one page, not the whole run (cooldown)', () => {
    const { inst, requested } = setup(3);

    inst._firstPage = 3;

    inst._maybeLoadPrevious();
    inst._maybeLoadPrevious();

    assert.deepStrictEqual(requested, ['/cat.html?p=2'], 'the second attempt is held off by the cooldown');
    assert.strictEqual(inst._upwardCooldown, true);
});

test('R2 scrolling up on page 1 loads no earlier page', () => {
    const { inst, requested } = setup(1);

    inst._maybeLoadPrevious();

    assert.deepStrictEqual(requested, []);
});

test('R3 the URL spy advances the page scrolling down and reverts scrolling up, via replaceState', () => {
    const { window, inst } = setup(2);
    const list = inst.element;
    const marker = (page, top) => {
        const li = window.document.createElement('li');

        li.className = 'item product product-item';
        li.setAttribute('data-cw-page', String(page));
        li.setAttribute('data-cw-page-start', '1');
        li.getBoundingClientRect = () => ({ top });
        list.appendChild(li);

        return li;
    };

    inst._activePage = 2;

    // innerHeight is 768 in jsdom, so the spy line sits at ~256px.
    const m1 = marker(1, -1000);
    const m2 = marker(2, -500);
    const m3 = marker(3, 100);

    // Scrolled down: page 3's start has crossed the line, so it is the active page.
    inst._runSpy();
    assert.strictEqual(window.location.search, '?p=3', 'URL advanced to the page scrolled into view');

    // Scrolled back up: page 3 drops below the line, page 2 is the deepest above it.
    m1.getBoundingClientRect = () => ({ top: -600 });
    m2.getBoundingClientRect = () => ({ top: 10 });
    m3.getBoundingClientRect = () => ({ top: 400 });

    inst._runSpy();
    assert.strictEqual(window.location.search, '?p=2', 'URL reverted scrolling back up, not only advanced');
    assert.strictEqual(window.history.length, 1, 'replaced the entry, added none');
});

test('R3 the bar URL always carries ?p= and _writeUrl replaces rather than pushes', () => {
    const { window, inst } = setup(2);

    assert.strictEqual(inst._barUrl(1), '/cat.html?p=1', 'page 1 still shown as ?p=1 in the address bar');
    assert.strictEqual(inst._barUrl(3), '/cat.html?p=3');

    inst._writeUrl(3);
    inst._writeUrl(1);

    assert.strictEqual(window.location.search, '?p=1');
    assert.strictEqual(window.history.length, 1, 'no history entries added');
});

test('R4 a scroll-up load refreshes the scroll measurements so downward loading keeps firing', () => {
    const { inst } = setup(3);
    let refreshed = 0;

    inst._firstPage = 3;
    inst._lastPage = 3;
    inst._scroller = { updateMeasurements: () => { refreshed += 1; } };

    inst._maybeLoadPrevious();

    assert.ok(refreshed >= 1, 'updateMeasurements called after the prepend');
    assert.strictEqual(inst._lastPage, 3, 'the last page loaded is not forgotten by a scroll-up load');
});

test('R4 the native pagination links stay in the DOM after a scroll-up load (pager never reappears, still crawlable)', () => {
    const { window, inst } = setup(3);

    inst._firstPage = 3;
    inst._maybeLoadPrevious();

    assert.strictEqual(window.document.querySelectorAll('.pages a').length, 1, 'server-rendered pager links untouched');
});

test('R5 the fetch URL advances ?p= and keeps a changed page size, never inflating product_list_limit', () => {
    const { inst } = setup(2, { url: 'https://shop.test/cat.html?product_list_limit=24&p=2' });

    // The library would increment the first query parameter it finds; the module
    // builds the URL itself so the page number advances and the size is kept.
    assert.strictEqual(inst._pageUrl(3), '/cat.html?product_list_limit=24&p=3');
    assert.strictEqual(inst._pageUrl(2), '/cat.html?product_list_limit=24&p=2');
    assert.strictEqual(inst._pageUrl(1), '/cat.html?product_list_limit=24', 'page 1 drops ?p= but keeps the size');
});

test('R6 the viewport is anchored by the inserted height, instantly, so it does not jump', () => {
    const { window, inst, scrolls } = setup(3);
    const anchor = window.document.querySelector('#p3i1');
    let top = 120;

    inst._firstPage = 3;

    // The anchor sits 120px down before the insert and 520px down after it.
    anchor.getBoundingClientRect = () => ({ top });

    const realPrepend = inst._prependPage;

    inst._prependPage = function () {
        const nodes = realPrepend.apply(this, arguments);

        top = 520;

        return nodes;
    };

    inst._loadPrevious();

    assert.deepStrictEqual(scrolls[0], { top: 400, left: 0, behavior: 'instant' });
});

test('R7 the Back/Forward restore uses the shared helper and still rebuilds pages in order', () => {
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

test('R7 the list is aria-busy during a scroll-up fetch and not afterwards', () => {
    const { window, $, inst } = setup(3);
    const states = [];

    inst._firstPage = 3;
    $.ajax = () => {
        states.push(inst.element.getAttribute('aria-busy'));

        return $.Deferred().resolve(pageHtml(2, 2)).promise();
    };

    inst._loadPrevious();

    assert.deepStrictEqual(states, ['true'], 'aria-busy set while the page is in flight');
    assert.strictEqual(inst.element.getAttribute('aria-busy'), null, 'and cleared once it lands');
});

test('R7 the spy announces the page politely without moving focus (no focus trap)', () => {
    const { window, inst } = setup(3);

    inst._firstPage = 3;

    const active = window.document.activeElement;

    inst._loadPrevious();

    assert.strictEqual(window.document.activeElement, active, 'an automatic load never moves focus');

    // The spy, not the loader, names the page as it scrolls into view.
    inst._announcePage(2);
    assert.strictEqual(window.document.querySelector('.cw-infinite-scroll__live').textContent, 'Page 2');
});

test('R7 a failed scroll-up fetch clears aria-busy, announces the error and leaves the list to retry', () => {
    const { window, inst } = setup(3, { fail: true });

    inst._firstPage = 3;
    inst._loadPrevious();

    assert.strictEqual(inst.element.getAttribute('aria-busy'), null);
    assert.strictEqual(window.document.querySelector('.cw-infinite-scroll__live').textContent, 'Could not load more products. Please try again.');
    assert.deepStrictEqual(ids(window), ['p3i1', 'p3i2'], 'nothing prepended on failure');
    assert.strictEqual(inst._firstPage, 3, 'first page unchanged, so the gesture can retry');
});

test('R8 bidirectional runs only with the setting on, Update Browser URL on, and an earlier page to reach', () => {
    const on = setup(3);
    const noBidi = setup(3, { settings: { bidirectional: false } });
    const noUrl = setup(3, { settings: { updateUrl: false } });
    const firstPage = setup(1);

    assert.strictEqual(on.inst._bidirectionalWanted(), true);
    assert.strictEqual(noBidi.inst._bidirectionalWanted(), false, 'off when the toggle is No');
    assert.strictEqual(noUrl.inst._bidirectionalWanted(), false, 'gated on Update Browser URL');
    assert.strictEqual(firstPage.inst._bidirectionalWanted(), false, 'nothing above page 1 to load');
});

test('R8 _maybeLoadPrevious does nothing when Bidirectional Scroll is off', () => {
    const { inst, requested } = setup(3, { settings: { bidirectional: false } });

    inst._firstPage = 3;
    inst._maybeLoadPrevious();

    assert.deepStrictEqual(requested, []);
});
