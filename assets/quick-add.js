/* ==========================================================================
   Quick Add — Modal (desktop) + Drawer (mobile)
   ========================================================================== */

document.addEventListener('DOMContentLoaded', function () {
  'use strict';

  var overlay = document.getElementById('quick-add-overlay');
  var modal   = document.getElementById('quick-add-modal');
  var drawer  = document.getElementById('quick-add-drawer');

  if (!overlay || !modal || !drawer) return;

  /* ---------- State ---------- */
  var currentProduct  = null;
  var currentVariants = [];
  var selectedOptions = {};
  var isOpen          = false;
  var qaColorMap      = null;
  var qaWholesale     = null; /* { cents, minQty } — lido do card */
  var qaStockMap      = null; /* { variantId: qty } — estoque real lido do card (Liquid) */
  var qaHandle        = '';

  /* "id:qty,id:qty" → { id: number|null } (vazio = desconhecido, sem teto) */
  function parseStockMap(val) {
    var map = null;
    if (!val) return null;
    String(val).split(',').forEach(function (entry) {
      var parts = String(entry).split(':');
      if (parts.length !== 2 || !parts[0]) return;
      var id = parseInt(parts[0], 10);
      if (isNaN(id)) return;
      var q = parts[1] === '' ? null : parseInt(parts[1], 10);
      if (!map) map = {};
      map[id] = (q == null || isNaN(q) || q < 0) ? null : q;
    });
    return map;
  }

  function parseColorMap(val) {
    var map = {};
    if (!val) return map;
    if (typeof val === 'string' && val.charAt(0) === '[') {
      try { val = JSON.parse(val); } catch (e) { val = val; }
    }
    if (Array.isArray(val)) {
      val.forEach(function (entry) {
        var parts = entry.split('#');
        if (parts.length === 2) {
          var name = parts[0].trim().replace(/:$/, '');
          var hex  = '#' + parts[1].trim();
          map[name.toLowerCase()] = hex;
        }
      });
    } else {
      String(val).split('|').forEach(function (entry) {
        var parts = entry.split('#');
        if (parts.length === 2) {
          var name = parts[0].trim().replace(/:$/, '');
          var hex  = '#' + parts[1].trim();
          map[name.toLowerCase()] = hex;
        }
      });
    }
    return map;
  }

  /* ---------- Helpers ---------- */
  function isMobile() { return window.innerWidth <= 768; }
  function getPanel()  { return isMobile() ? drawer : modal; }

  function money(val) {
    // .json returns prices as strings like "15.00", .js returns integers in cents
    var num = parseFloat(String(val).replace(',', '.'));
    if (isNaN(num)) return 'R$ 0,00';
    // If value looks like cents (integer > 100 and no decimal point in original)
    if (Number.isInteger(num) && num > 100) num = num / 100;
    return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function esc(str) {
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function colorFromName(name) {
    var n = String(name).toLowerCase();
    if (qaColorMap && qaColorMap[n]) return qaColorMap[n];
    if (/preto|black/.test(n))           return '#111111';
    if (/branco|white/.test(n))          return '#ffffff';
    if (/azul.royal|royal.blue/.test(n)) return '#4169e1';
    if (/verm|red/.test(n))              return '#e60000';
    if (/azul|blue/.test(n))             return '#0044ff';
    if (/verde|green/.test(n))           return '#00aa33';
    if (/rosa|pink/.test(n))             return '#ff69b4';
    if (/amarelo|yellow/.test(n))        return '#f5c518';
    if (/laranja|orange/.test(n))        return '#ff6600';
    if (/cinza|grey|gray/.test(n))       return '#888888';
    if (/roxo|purple|violeta/.test(n))   return '#7b00ff';
    if (/marrom|brown/.test(n))          return '#8b4513';
    if (/bege|beige|creme|off/.test(n))  return '#f5f0dc';
    if (/vinho/.test(n))                 return '#722F37';
    return '#cccccc';
  }

  function fixUrl(url) {
    if (!url) return '';
    if (url.startsWith('//')) return 'https:' + url;
    return url;
  }

  function optionName(idx) {
    var opt = currentProduct.options[idx];
    return (opt && typeof opt === 'object') ? opt.name : String(opt);
  }

  function optionValues(idx) {
    var opt = currentProduct.options[idx];
    if (opt && typeof opt === 'object' && Array.isArray(opt.values)) return opt.values;
    return currentVariants
      .map(function (v) { return v.options[idx]; })
      .filter(function (v, i, a) { return a.indexOf(v) === i; });
  }

  function findVariant() {
    if (!currentProduct) return null;
    return currentVariants.find(function (v) {
      return v.options.every(function (opt, i) {
        return selectedOptions[optionName(i)] === opt;
      });
    }) || null;
  }

  function renderPrice(variant) {
    if (!variant) return '<span class="qa-price">—</span>';
    var price = parseFloat(String(variant.price).replace(',', '.'));
    var compare = variant.compare_at_price ? parseFloat(String(variant.compare_at_price).replace(',', '.')) : null;
    if (compare && compare > price) {
      var pct = Math.round((compare - price) / compare * 100);
      return '<span class="qa-price qa-price--sale">' + money(price) + '</span> ' +
             '<span class="qa-price--compare">' + money(compare) + '</span> ' +
             '<span class="qa-price--badge">-' + pct + '%</span>';
    }
    return '<span class="qa-price">' + money(price) + '</span>';
  }

  /* ---------- Render atacado (metafield do card) ---------- */
  function readWholesaleFromCard(card) {
    if (!card) return null;
    /* 1) raiz do card (funciona até em produto esgotado, sem botão quick-add) */
    var cents = parseInt(card.dataset.wholesaleCents || card.getAttribute('data-wholesale-cents') || '0', 10);
    var minQty = card.dataset.wholesaleMinQty || card.getAttribute('data-wholesale-min-qty') || '';
    /* 2) fallback: botão quick-add */
    if (!cents) {
      var btn = card.querySelector('.product-card__quick-add');
      cents = btn ? parseInt(btn.dataset.wholesaleCents || btn.getAttribute('data-wholesale-cents') || '0', 10) : 0;
      if (!cents) return null;
      minQty = btn.dataset.wholesaleMinQty || btn.getAttribute('data-wholesale-min-qty') || '';
    }
    return { cents: cents, minQty: minQty };
  }

  function renderWholesale(panel) {
    var el = panel.querySelector('[data-qa-wholesale]');
    if (!el) return;
    if (qaWholesale && qaWholesale.cents > 0) {
      el.innerHTML = '<span class="qa-wholesale__label">Atacado:</span> ' +
        '<strong class="qa-wholesale__price">' + money(qaWholesale.cents) + '</strong>' +
        (qaWholesale.minQty ? ' <span class="qa-wholesale__min">(mín. ' + esc(qaWholesale.minQty) + ' un.)</span>' : '');
      el.style.display = '';
    } else {
      el.innerHTML = '';
      el.style.display = 'none';
    }
  }

  function syncDetailsLinks() {
    var url = qaHandle ? '/products/' + qaHandle : '#';
    [modal, drawer].forEach(function (panel) {
      var link = panel.querySelector('[data-qa-details]');
      if (link) link.setAttribute('href', url);
    });
  }

  /* ---------- Drawer vitrine (mobile): mídia, badges, total, share, coração ---------- */
  function normTags(product) {
    var t = product.tags;
    if (Array.isArray(t)) return t.join(' ').toLowerCase();
    return String(t || '').toLowerCase();
  }

  function drawerImgSrc(img) {
    if (!img) return '';
    if (typeof img === 'string') return fixUrl(img);
    return fixUrl(img.src || img.url || '');
  }

  function populateDrawerMedia(product) {
    var main = drawer.querySelector('[data-qa-main-image]');
    var box = drawer.querySelector('[data-qa-thumbs]');
    var badges = drawer.querySelector('[data-qa-badges]');
    var images = product.images || [];
    if (main) {
      main.src = drawerImgSrc(images[0]);
      main.alt = product.title || '';
    }
    if (box) {
      box.innerHTML = '';
      images.slice(0, 4).forEach(function (img, i) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'qa-sheet__thumb' + (i === 0 ? ' active' : '');
        b.setAttribute('aria-label', 'Ver foto ' + (i + 1));
        b.style.backgroundImage = 'url("' + drawerImgSrc(img) + '")';
        b.addEventListener('click', function (e) { e.stopPropagation(); setDrawerImage(i); });
        box.appendChild(b);
      });
    }
    if (badges) {
      var html = '';
      if (/(^|[\s,])(novo|new|lançamento|lancamento)([\s,]|$)/.test(normTags(product))) {
        html += '<span class="qa-sheet__badge qa-sheet__badge--new">New</span>';
      }
      var avail = (currentVariants || []).filter(function (v) { return v.available; });
      var v0 = avail[0] || currentVariants[0];
      if (v0) {
        var p = parseFloat(String(v0.price).replace(',', '.'));
        var c = v0.compare_at_price ? parseFloat(String(v0.compare_at_price).replace(',', '.')) : 0;
        if (c > p) html += '<span class="qa-sheet__badge qa-sheet__badge--off">Discount ' + Math.round((c - p) / c * 100) + '%</span>';
      }
      badges.innerHTML = html;
    }
  }

  function setDrawerImage(idx) {
    var images = (currentProduct && currentProduct.images) || [];
    if (idx < 0 || idx >= images.length) return;
    var main = drawer.querySelector('[data-qa-main-image]');
    if (main) main.src = drawerImgSrc(images[idx]);
    drawer.querySelectorAll('.qa-sheet__thumb').forEach(function (t, i) { t.classList.toggle('active', i === idx); });
  }

  function syncWishlistHeart(product) {
    var heart = drawer.querySelector('[data-qa-wishlist]');
    if (!heart || !product) return;
    heart.dataset.productId = String(product.id);
    var has = window.WishlistStore && window.WishlistStore.has(String(product.id));
    heart.classList.toggle('is-active', !!has);
  }

  function updateDrawerTotal() {
    var totalEl = drawer.querySelector('[data-qa-total]');
    if (!totalEl) return;
    var v = findVariant();
    var qtyInput = drawer.querySelector('.qa-qty__input');
    var qty = qtyInput ? (parseInt(qtyInput.value, 10) || 1) : 1;
    if (!v) { totalEl.textContent = '—'; return; }
    var priceVal = parseFloat(String(v.price).replace(',', '.'));
    if (priceVal > 100) priceVal = priceVal / 100;
    totalEl.textContent = money(priceVal * qty);
  }

  function flashShare(btn) {
    if (!btn || btn.dataset.done) return;
    btn.dataset.done = '1';
    var orig = btn.innerHTML;
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><polyline points="20 6 9 17 4 12"/></svg>';
    setTimeout(function () { btn.innerHTML = orig; delete btn.dataset.done; }, 1500);
  }

  /* ---------- Render options (sempre bloco) ---------- */
  function renderOptions(container) {
    var html = '';
    for (var idx = 0; idx < currentProduct.options.length; idx++) {
      var name    = optionName(idx);
      var values  = optionValues(idx);
      var sel     = selectedOptions[name] || values[0];
      var isColor = /cor|color/i.test(name);

      html += '<div class="qa-option" data-option-name="' + esc(name) + '" data-option-index="' + idx + '" style="margin-bottom:16px;">';
      html += '<span class="qa-option__label">' + esc(name) + ': ' + (isColor ? '<span data-selected-label style="font-weight:400;color:#757575;text-transform:none;letter-spacing:0;">' + esc(sel) + '</span>' : '') + '</span>';
      html += '<div class="qa-size-grid" style="margin-top:8px; display:flex; flex-wrap:wrap; gap:8px;">';
      for (var si = 0; si < values.length; si++) {
        var sval  = values[si];
        var avail = currentVariants.some(function (v) { return v.options[idx] === sval && v.available; });
        html += '<button class="qa-size-btn' + (sval === sel ? ' selected' : '') + (!avail ? ' unavailable' : '') + '" ' +
                'data-value="' + esc(sval) + '">' + esc(sval) + '</button>';
      }
      html += '</div>';
      html += '</div>';
    }
    container.innerHTML = html;

    container.querySelectorAll('.qa-size-btn').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var wrap = btn.closest('[data-option-name]');
        var optionNameVal = wrap.dataset.optionName;
        var isColor = optionNameVal && (optionNameVal.toLowerCase().indexOf('cor') === 0 || optionNameVal.toLowerCase().indexOf('color') === 0);
        if (isColor && btn.classList.contains('unavailable')) return;

        wrap.querySelectorAll('.qa-size-btn').forEach(function (b) { b.classList.remove('selected'); });
        btn.classList.add('selected');
        selectedOptions[wrap.dataset.optionName] = btn.dataset.value;
        var lbl = wrap.querySelector('[data-selected-label]');
        if (lbl) lbl.textContent = btn.dataset.value;
        syncPanel(getPanel());
        updateOptionAvailability();
        updateGalleryForVariant();
        updateDrawerTotal();
      });
    });
  }

  function updatePriceInfo(panel, variant) {
    var pe = panel.querySelector('[data-qa-price]');
    if (pe) pe.innerHTML = renderPrice(variant);

    var pixEl = panel.querySelector('[data-qa-pix]');
    var instEl = panel.querySelector('[data-qa-installments]');

    if (!variant) {
      if (pixEl) pixEl.innerHTML = '';
      if (instEl) instEl.innerHTML = '';
      return;
    }

    var priceVal = parseFloat(String(variant.price).replace(',', '.'));
    if (priceVal > 100) priceVal = priceVal / 100;

    // PIX Calculations (5% discount)
    if (pixEl) {
      var pixPriceVal = priceVal * 0.95;
      var pixFormatted = money(pixPriceVal);
      pixEl.innerHTML = '<img src="https://cdn.simpleicons.org/pix/32BCAD" width="16" height="16" alt="Pix" aria-hidden="true" style="flex-shrink:0;display:inline-block;vertical-align:middle;margin-right:6px;">' +
                        '<span>ou <strong>' + pixFormatted + '</strong> à vista no PIX (5% off)</span>';
    }

    // Installments Calculations (config global: Configurações do tema > Parcelamento)
    if (instEl) {
      var instCfg = window.NegaRosaParcelas || {};
      var maxParcelas = parseInt(instCfg.max, 10);
      if (isNaN(maxParcelas) || maxParcelas < 1) maxParcelas = 6;
      if (instCfg.enabled === false) {
        instEl.innerHTML = '';
        instEl.style.display = 'none';
      } else {
        instEl.style.display = '';
        var parcelaVal = priceVal / maxParcelas;
        var parcelaFormatted = money(parcelaVal);
        instEl.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:inline-block;vertical-align:middle;margin-right:6px;color:var(--color-text-light);"><rect x="2" y="6" width="20" height="13" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>' +
                           '<span>ou até <strong>' + maxParcelas + 'x</strong> de <strong>' + parcelaFormatted + '</strong> <em>sem juros</em></span>';
      }
    }
  }

  function syncPanel(panel) {
    var v = findVariant();
    updatePriceInfo(panel, v);
    setButton(panel, v);
    clampQty(panel);
  }

  function setButton(panel, variant) {
    var btn = panel.querySelector('.qa-add-btn');
    var textEl = btn && btn.querySelector('[data-btn-text]');
    if (!btn || !textEl) return;
    if (variant && variant.available) {
      btn.disabled = false;
      btn.dataset.variantId = variant.id;
      textEl.textContent = 'Adicionar à Sacola';
    } else {
      btn.disabled = true;
      btn.dataset.variantId = '';
      textEl.textContent = variant ? 'Esgotado' : '—';
    }
  }

  function updateOptionAvailability() {
    var panels = [modal, drawer];
    panels.forEach(function (panel) {
      panel.querySelectorAll('[data-option-index]').forEach(function (wrap) {
        var idx = parseInt(wrap.dataset.optionIndex, 10);
        wrap.querySelectorAll('.qa-size-btn').forEach(function (btn) {
          var val = btn.dataset.value;
          var avail = currentVariants.some(function (v) {
            for (var oi = 0; oi < currentProduct.options.length; oi++) {
              if (oi === idx) continue;
              var sel = selectedOptions[optionName(oi)];
              if (sel != null && v.options[oi] !== sel) return false;
            }
            return v.options[idx] === val && v.available;
          });
          btn.classList.toggle('unavailable', !avail);
        });
      });
    });
  }

  function populatePanel(panel, product) {
    var variant = findVariant() || currentVariants[0];
    var t = panel.querySelector('[data-qa-type]');    if (t) t.textContent = product.type || '';
    var ti = panel.querySelector('[data-qa-title]');  if (ti) ti.textContent = product.title;

    updatePriceInfo(panel, variant);
    renderWholesale(panel);
    if (panel === drawer && product) {
      populateDrawerMedia(product);
      syncWishlistHeart(product);
      updateDrawerTotal();
    }
    
    var oe = panel.querySelector('[data-qa-options]'); if (oe) renderOptions(oe);
    setButton(panel, variant);
    var thumb = panel.querySelector('[data-qa-thumb]');
    if (thumb && product.images && product.images[0]) {
      var thumbImg = product.images[0];
      var thumbSrc = typeof thumbImg === 'string' ? thumbImg : (thumbImg.src || thumbImg.url || '');
      thumb.src = fixUrl(thumbSrc);
      thumb.alt = product.title;
    }
  }

  /* ---------- Update gallery image when color changes ---------- */
  function updateGalleryForVariant() {
    var variant = findVariant();
    if (!variant || !currentProduct) return;
    if (isMobile()) {
      /* Drawer vitrine: troca a foto principal pela da variante */
      var target = null;
      if (variant.featured_image) {
        target = typeof variant.featured_image === 'string' ? variant.featured_image : (variant.featured_image.src || variant.featured_image.url);
      }
      if (target) {
        var src = fixUrl(target);
        var dMain = drawer.querySelector('[data-qa-main-image]');
        if (dMain) dMain.src = src;
        var imgs = currentProduct.images || [];
        var di = imgs.findIndex(function (img) {
          var u = typeof img === 'string' ? img : (img.src || img.url || '');
          return fixUrl(u) === src;
        });
        drawer.querySelectorAll('.qa-sheet__thumb').forEach(function (t, i) { t.classList.toggle('active', i === di); });
      }
      return;
    }

    var mainImg = modal.querySelector('[data-qa-main-image]');
    if (!mainImg) return;

    var images = currentProduct.images || [];
    var targetImage = null;

    // 1. Try variant's own featured image first
    if (variant.featured_image) {
      targetImage = typeof variant.featured_image === 'string' ? variant.featured_image : (variant.featured_image.src || variant.featured_image.url);
    }

    // 2. Fallback to image linked via image_id
    if (!targetImage && variant.image_id) {
      var matchedImg = images.find(function (img) {
        return (typeof img === 'object' && img !== null) ? img.id === variant.image_id : false;
      });
      if (matchedImg) {
        targetImage = typeof matchedImg === 'string' ? matchedImg : (matchedImg.src || matchedImg.url);
      }
    }

    // 3. Fallback to variant_ids matching
    if (!targetImage) {
      var matchedImg = images.find(function (img) {
        return (typeof img === 'object' && img !== null && img.variant_ids) ? img.variant_ids.indexOf(variant.id) !== -1 : false;
      });
      if (matchedImg) {
        targetImage = typeof matchedImg === 'string' ? matchedImg : (matchedImg.src || matchedImg.url);
      }
    }

    // 4. Default to first image
    if (!targetImage && images.length > 0) {
      targetImage = typeof images[0] === 'string' ? images[0] : (images[0].src || images[0].url);
    }

    if (targetImage) {
      var src = fixUrl(targetImage);
      mainImg.style.opacity = '0';
      setTimeout(function () {
        mainImg.src = src;
        mainImg.style.opacity = '1';
      }, 150);

      var prev = modal.querySelector('[data-qa-prev]');
      var next = modal.querySelector('[data-qa-next]');
      var imgIndex = images.findIndex(function (img) {
        var imgUrl = typeof img === 'string' ? img : (img.src || img.url || '');
        return fixUrl(imgUrl) === src;
      });
      currentImgIdx = imgIndex >= 0 ? imgIndex : 0;
      if (prev) prev.disabled = currentImgIdx === 0;
      if (next) next.disabled = currentImgIdx === images.length - 1;

      var dots = modal.querySelectorAll('.quick-add-modal__thumb-dot');
      dots.forEach(function (d, i) { d.classList.toggle('active', i === currentImgIdx); });
    }
  }

  var galleryImages = [];
  var currentImgIdx = 0;

  function showImage(idx, images) {
    if (idx < 0 || idx >= images.length) return;
    currentImgIdx = idx;
    var img  = modal.querySelector('[data-qa-main-image]');
    var dots = modal.querySelector('[data-qa-dots]');
    var prev = modal.querySelector('[data-qa-prev]');
    var next = modal.querySelector('[data-qa-next]');
    if (!img) return;
    img.style.opacity = '0';
    var imgUrl = typeof images[idx] === 'string' ? images[idx] : (images[idx].src || images[idx].url || '');
    setTimeout(function () { img.src = fixUrl(imgUrl); img.style.opacity = '1'; }, 150);
    if (dots) dots.querySelectorAll('.quick-add-modal__thumb-dot').forEach(function (d, di) { d.classList.toggle('active', di === idx); });
    if (prev) prev.disabled = idx === 0;
    if (next) next.disabled = idx === images.length - 1;
  }

  function populateGallery(images) {
    galleryImages = images;
    currentImgIdx = 0;
    var img  = modal.querySelector('[data-qa-main-image]');
    var dots = modal.querySelector('[data-qa-dots]');
    var prev = modal.querySelector('[data-qa-prev]');
    var next = modal.querySelector('[data-qa-next]');
    if (!img || !images.length) return;
    var mainSrc = typeof images[0] === 'string' ? images[0] : (images[0].src || images[0].url || '');
    img.src = fixUrl(mainSrc);
    img.style.opacity = '1';
    img.alt = currentProduct ? currentProduct.title : '';

    if (prev) { prev.disabled = true; prev.onclick = function (e) { e.stopPropagation(); showImage(currentImgIdx - 1, galleryImages); }; }
    if (next) { next.disabled = images.length <= 1; next.onclick = function (e) { e.stopPropagation(); showImage(currentImgIdx + 1, galleryImages); }; }

    if (!dots) return;
    dots.innerHTML = '';
    if (images.length > 1) {
      images.slice(0, 6).forEach(function (image, i) {
        var dot = document.createElement('button');
        dot.className = 'quick-add-modal__thumb-dot' + (i === 0 ? ' active' : '');
        dot.setAttribute('aria-label', 'Imagem ' + (i + 1));
        dot.addEventListener('click', function (e) {
          e.stopPropagation();
          showImage(i, galleryImages);
        });
        dots.appendChild(dot);
      });
    }
  }

  /* ---------- Open ---------- */
  function openQuickAdd(handle, wholesale, stock) {
    isOpen = true;
    qaHandle = handle || '';
    qaWholesale = wholesale || null;
    qaStockMap = parseStockMap(stock);
    syncDetailsLinks();
    overlay.classList.add('active');
    document.body.classList.add('modal-open');

    var panel = getPanel();
    var ti = panel.querySelector('[data-qa-title]'); if (ti) ti.textContent = 'Carregando…';
    var pe = panel.querySelector('[data-qa-price]');  if (pe) pe.innerHTML = '';
    var oe = panel.querySelector('[data-qa-options]'); if (oe) oe.innerHTML = '';

    if (!isMobile()) {
      var mi = modal.querySelector('[data-qa-main-image]'); if (mi) mi.src = '';
      modal.classList.add('active');
      modal.setAttribute('aria-hidden', 'false');
    } else {
      /* Force display:block first, then next frame add .active so transform transitions */
      drawer.style.display = 'block';
      drawer.setAttribute('aria-hidden', 'false');
      // eslint-disable-next-line no-unused-expressions
      drawer.offsetHeight; /* force reflow */
      requestAnimationFrame(function () { drawer.classList.add('active'); });
    }

    fetch('/products/' + handle + '.js')
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) {
        var product     = data.product || data;
        currentProduct  = product;
        currentVariants = product.variants || [];

        /* Estoque real vindo do card (Liquid) — o /products/*.js não expõe inventory_quantity */
        if (qaStockMap) {
          currentVariants.forEach(function (v) {
            if (Object.prototype.hasOwnProperty.call(qaStockMap, v.id) && qaStockMap[v.id] != null) {
              v.inventory_quantity = qaStockMap[v.id];
            }
          });
        }

        console.log('[QuickAdd] Product:', product.title, 'Options:', JSON.stringify(product.options), 'Variants:', product.variants ? product.variants.length : 0);
        currentVariants.forEach(function (v) {
          if (v.available === undefined) {
            v.available = (v.inventory_management == null || v.inventory_management === '') || v.inventory_policy === 'continue' || Number(v.inventory_quantity) > 0;
          }
          console.log('[QuickAdd] Variant:', v.id, v.title, 'options:', v.options ? JSON.stringify(v.options) : JSON.stringify([v.option1, v.option2, v.option3]), 'mgmt:', v.inventory_management, 'policy:', v.inventory_policy, 'qty:', v.inventory_quantity, 'available:', v.available);
          if (!Array.isArray(v.options)) {
            var opts = [v.option1, v.option2, v.option3];
            v.options = [];
            for (var oi = 0; oi < currentProduct.options.length; oi++) {
              v.options.push(opts[oi] != null ? opts[oi] : '');
            }
          }
        });

        selectedOptions = {};

        var first = currentVariants[0];
        if (first) {
          for (var i = 0; i < currentProduct.options.length; i++) {
            selectedOptions[optionName(i)] = first.options[i];
          }
        }

        var images = product.images || [];
        if (!isMobile()) { populateGallery(images); populatePanel(modal, product); }
        else              { populatePanel(drawer, product); }
        updateOptionAvailability();
      })
      .catch(function (err) { console.error('[QuickAdd]', err); });
  }

  /* ---------- Close ---------- */
  function closeQuickAdd() {
    isOpen = false;
    closeQaSizeGuide();
    overlay.classList.remove('active');
    modal.classList.remove('active');
    modal.setAttribute('aria-hidden', 'true');
    drawer.classList.remove('active');
    drawer.setAttribute('aria-hidden', 'true');
    /* clear inline display/styles after slide-out finishes so CSS default (none) takes over */
    setTimeout(function () { if (!isOpen) { drawer.style.display = ''; drawer.style.transform = ''; drawer.classList.remove('dragging'); } }, 400);
    document.body.classList.remove('modal-open');
    currentProduct = null;
    selectedOptions = {};
    qaColorMap = null;
    qaWholesale = null;
    qaStockMap = null;
    qaHandle = '';
  }

  /* Bolha pequena de aviso (mesmo padrão da página de produto) */
  var qaToastTimer = null;
  function showQaToast(msg) {
    if (!msg) return;
    var el = document.getElementById('QaToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'QaToast';
      el.className = 'qa-toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(qaToastTimer);
    qaToastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  /* ---------- Add to cart ---------- */
  /* Qtd da variante já presente na sacola (mesmo padrão do complete-look) */
  function cartQtyForVariant(variantId, cb) {
    fetch('/cart.js', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (cart) {
      var q = 0;
      if (cart && cart.items) {
        for (var i = 0; i < cart.items.length; i++) {
          if (cart.items[i].variant_id === variantId || cart.items[i].id === variantId) { q = cart.items[i].quantity; break; }
        }
      }
      cb(q);
    }).catch(function () { cb(0); });
  }

  function postAddToCart(btn, variantId, qty) {
    var textEl   = btn.querySelector('[data-btn-text]');
    var origText = textEl.textContent;
    btn.classList.add('loading'); btn.disabled = true; textEl.textContent = '';
    fetch('/cart/add.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: variantId, quantity: qty }] })
    })
    .then(function (r) { return r.json(); })
    .then(function (data) {
      btn.classList.remove('loading');
      if (data.status) { btn.disabled = false; textEl.textContent = origText; showQaToast(data.description || 'Não foi possível adicionar.'); return; }
      btn.classList.add('success'); textEl.textContent = 'Adicionado ✓';
      updateCartCount();
      if (window.NegaRosaCartTimer) window.NegaRosaCartTimer.bump();
      setTimeout(function () { btn.classList.remove('success'); btn.disabled = false; textEl.textContent = origText; closeQuickAdd(); }, 1200);
    })
    .catch(function () { btn.classList.remove('loading'); btn.disabled = false; textEl.textContent = origText; showQaToast('Erro de conexão. Tente novamente.'); });
  }

  function handleAddToCart(btn) {
    var variantId = parseInt(btn.dataset.variantId, 10);
    if (!variantId) return;
    var panel    = btn.closest('#quick-add-modal') || btn.closest('#quick-add-drawer');
    var qtyInput = panel ? panel.querySelector('.qa-qty__input') : null;
    var qty      = qtyInput ? (parseInt(qtyInput.value, 10) || 1) : 1;
    if (qty < 1) qty = 1;
    var vv = null;
    for (var vi = 0; vi < currentVariants.length; vi++) { if (currentVariants[vi].id === variantId) { vv = currentVariants[vi]; break; } }
    var vmax = variantMaxQty(vv);
    if (vmax == null) { postAddToCart(btn, variantId, qty); return; }
    if (vmax < 1) { showQaToast('Esta variação está esgotada.'); return; }
    if (qty > vmax) { qty = vmax; if (qtyInput) qtyInput.value = qty; }
    /* Se a sacola já tem todo o estoque, avisa sem nem tentar o POST */
    cartQtyForVariant(variantId, function (inCart) {
      var rest = vmax - inCart;
      if (rest <= 0) {
        showQaToast('Você já adicionou toda a quantidade disponível em estoque (' + vmax + ' un.).');
        return;
      }
      if (qty > rest) {
        qty = rest;
        if (qtyInput) qtyInput.value = qty;
        if (panel && panel.id === 'quick-add-drawer') updateDrawerTotal();
        showQaToast('Só restam ' + rest + ' un. em estoque — ajustamos a quantidade.');
      }
      postAddToCart(btn, variantId, qty);
    });
  }

  function updateCartCount() {
    fetch('/cart.js').then(function (r) { return r.json(); }).then(function (cart) {
      document.querySelectorAll('.header__cart-count').forEach(function (el) {
        el.textContent = cart.item_count;
        el.style.display = cart.item_count > 0 ? 'flex' : 'none';
      });
    });
  }

  /* Estoque máximo da variante selecionada.
     null = sem teto (sem gestão, venda liberada OU quantidade desconhecida:
     o /products/*.js público não expõe inventory_quantity). */
  function variantMaxQty(v) {
    if (!v) return null;
    var managed = v.inventory_management != null && v.inventory_management !== '';
    if (!managed || v.inventory_policy === 'continue') return null;
    if (v.inventory_quantity == null || v.inventory_quantity === '') return null;
    var q = parseInt(v.inventory_quantity, 10);
    if (isNaN(q) || q < 0) return null;
    return q;
  }

  function clampQty(panel) {
    var input = panel ? panel.querySelector('.qa-qty__input') : null;
    if (!input) return 1;
    var v = parseInt(input.value, 10);
    if (isNaN(v) || v < 1) v = 1;
    var max = variantMaxQty(findVariant());
    if (max != null) {
      if (max < 1) { input.value = 1; return 1; }
      if (v > max) v = max;
    }
    input.value = v;
    return v;
  }

  /* ---------- Qty ---------- */
  [modal, drawer].forEach(function (panel) {
    var input = panel.querySelector('.qa-qty__input');
    var minus = panel.querySelector('[data-qa-qty-minus]');
    var plus  = panel.querySelector('[data-qa-qty-plus]');
    if (minus && input) minus.addEventListener('click', function (e) { e.stopPropagation(); var v = parseInt(input.value)||1; if(v>1) input.value=v-1; updateDrawerTotal(); });
    if (plus  && input) plus.addEventListener('click',  function (e) { e.stopPropagation(); input.value=(parseInt(input.value)||1)+1; clampQty(panel); updateDrawerTotal(); });
    if (input) input.addEventListener('change', function () { clampQty(panel); updateDrawerTotal(); });
  });

  /* ---------- Clicks INSIDE modal/drawer — stop propagation ---------- */
  modal.addEventListener('click', function (e) {
    e.stopPropagation();
    if (e.target.closest('#quick-add-modal-close')) { closeQuickAdd(); return; }
    var btn = e.target.closest('.qa-add-btn');
    if (btn && !btn.disabled) handleAddToCart(btn);
  });

  drawer.addEventListener('click', function (e) {
    e.stopPropagation();
    if (e.target.closest('[data-qa-close]')) { closeQuickAdd(); return; }
    var share = e.target.closest('[data-qa-share]');
    if (share) {
      var url = window.location.origin + '/products/' + qaHandle;
      if (navigator.share) {
        navigator.share({ title: (currentProduct && currentProduct.title) || document.title, url: url }).catch(function () {});
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(url).then(function () { flashShare(share); }, function () {});
      }
      return;
    }
    var heart = e.target.closest('[data-qa-wishlist]');
    if (heart) {
      var pid = heart.dataset.productId || (currentProduct && String(currentProduct.id));
      if (pid && window.WishlistStore) {
        if (window.WishlistStore.has(pid)) {
          window.WishlistStore.remove(pid);
          heart.classList.remove('is-active');
        } else {
          var mainImg = drawer.querySelector('[data-qa-main-image]');
          window.WishlistStore.save(pid, {
            title: currentProduct ? currentProduct.title : '',
            url: '/products/' + qaHandle,
            image: mainImg ? mainImg.src : '',
            price: ''
          });
          heart.classList.add('is-active');
          if (navigator.vibrate) { try { navigator.vibrate(15); } catch (_) {} }
        }
      }
      return;
    }
    if (e.target.closest('[data-qa-sg-close]')) { closeQaSizeGuide(false); return; }
    var sgBtn = e.target.closest('[data-qa-size-guide]');
    if (sgBtn) { openQaSizeGuide(); return; }
    var btn = e.target.closest('.qa-add-btn');
    if (btn && !btn.disabled) handleAddToCart(btn);
  });

  /* Popup mora no <body> (fora do drawer) — fecha/abre por delegação global */
  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-qa-sg-close]')) {
      e.stopPropagation();
      closeQaSizeGuide();
      return;
    }
    if (e.target.closest('.qa-sg__overlay')) {
      e.stopPropagation();
      closeQaSizeGuide();
    }
  });

  /* ---------- Clicks OUTSIDE — document listener ---------- */
  document.addEventListener('click', function (e) {
    /* Open quick-add */
    var qaBtn = e.target.closest('.product-card__quick-add');
    if (qaBtn) {
      e.preventDefault();
      e.stopPropagation();
      var handle = qaBtn.dataset.productHandle;
      qaColorMap = parseColorMap(qaBtn.dataset.colorMap);
      var qaCard = qaBtn.closest('.product-card');
      if (handle) openQuickAdd(handle, readWholesaleFromCard(qaCard), qaCard && qaCard.dataset ? qaCard.dataset.variantStock : '');
      return;
    }

    /* Mobile: tocar no produto (foto/título) abre o drawer em vez de navegar */
    if (isMobile()) {
      var prodLink = e.target.closest('.product-card a[href*="/products/"]');
      if (prodLink && !e.target.closest('.product-card__wishlist')) {
        var card = prodLink.closest('.product-card');
        var cardHandle = card && card.dataset ? card.dataset.productHandle : '';
        if (!cardHandle) {
          var m = (prodLink.getAttribute('href') || '').match(/\/products\/([^\/?#]+)/);
          if (m) cardHandle = m[1];
        }
        if (cardHandle) {
          e.preventDefault();
          e.stopPropagation();
          var cardQaBtn = card ? card.querySelector('.product-card__quick-add') : null;
          qaColorMap = parseColorMap(cardQaBtn && cardQaBtn.dataset.colorMap);
          openQuickAdd(cardHandle, readWholesaleFromCard(card), card && card.dataset ? card.dataset.variantStock : '');
          return;
        }
      }
    }

    /* Close on overlay click */
    if (isOpen && e.target === overlay) {
      closeQuickAdd();
    }
  });

  /* Escape (fecha popup do guia antes do drawer) */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var sg = getQaSg();
    if (sg && sg.classList.contains('open')) { closeQaSizeGuide(); return; }
    if (isOpen) closeQuickAdd();
  });

  /* ---------- Tabela de Medidas (popup dentro do drawer) ---------- */
  var qaSgCache = {};

  /* O drawer tem overflow-y + transform: o popup absolute dentro dele abre
     fora da tela. Move p/ o <body> (position: fixed cobre a viewport). */
  var qaSgEl = drawer.querySelector('[data-qa-sg]');
  if (qaSgEl && qaSgEl.parentElement !== document.body) {
    document.body.appendChild(qaSgEl);
  }
  function getQaSg() {
    if (!qaSgEl || !qaSgEl.isConnected) {
      qaSgEl = document.querySelector('[data-qa-sg]');
    }
    return qaSgEl;
  }

  function openQaSizeGuide() {
    var wrap = getQaSg();
    var body = wrap && wrap.querySelector('[data-qa-sg-body]');
    if (!wrap || !body || !qaHandle) return;
    if (wrap.classList.contains('open')) return;
    wrap.classList.remove('closing');
    wrap.classList.add('open');
    wrap.setAttribute('aria-hidden', 'false');
    if (qaSgCache[qaHandle] !== undefined) { renderQaSizeGuide(qaSgCache[qaHandle]); return; }
    body.innerHTML = '<div class="qa-sg__loading">Carregando medidas…</div>';
    fetch('/products/' + qaHandle + '?view=sizeguide')
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) { qaSgCache[qaHandle] = data; renderQaSizeGuide(data); })
      .catch(function () { renderQaSizeGuide(null); });
  }

  function renderQaSizeGuide(raw) {
    var wrap = getQaSg();
    var body = wrap && wrap.querySelector('[data-qa-sg-body]');
    if (!body) return;
    if (typeof raw === 'string') {
      raw = raw.trim();
      try { raw = JSON.parse(raw); } catch (e) { /* mantém como texto */ }
    }
    if (raw && Array.isArray(raw)) raw = { categories: raw };
    if (raw && raw.categories && raw.categories.length) {
      var html = '';
      if (raw.categories.length > 1) {
        html += '<div class="sg-tabs">';
        raw.categories.forEach(function (cat, i) {
          html += '<button type="button" class="sg-tab' + (i === 0 ? ' active' : '') + '" data-qa-sg-tab="' + i + '">' + esc(cat.name) + '</button>';
        });
        html += '</div>';
      }
      raw.categories.forEach(function (cat, ci) {
        html += '<div class="sg-table-wrap' + (ci === 0 ? ' active' : '') + '" data-qa-sg-table="' + ci + '">';
        if (raw.categories.length === 1 && cat.name) html += '<h3 class="sg-category-title">' + esc(cat.name) + '</h3>';
        html += '<div class="sg-table-scroll">';
        html += '<table class="sg-table">';
        if (cat.headers && cat.headers.length) {
          html += '<thead><tr>';
          cat.headers.forEach(function (h) { html += '<th>' + esc(h) + '</th>'; });
          html += '</tr></thead>';
        }
        if (cat.rows && cat.rows.length) {
          html += '<tbody>';
          cat.rows.forEach(function (row) {
            html += '<tr>';
            row.forEach(function (cell) { html += '<td>' + esc(cell) + '</td>'; });
            html += '</tr>';
          });
          html += '</tbody>';
        }
        html += '</table>';
        html += '</div>';
        if (cat.footnote) html += '<p class="sg-footnote">' + esc(cat.footnote) + '</p>';
        html += '</div>';
      });
      body.innerHTML = html;
      body.querySelectorAll('[data-qa-sg-tab]').forEach(function (tab) {
        tab.addEventListener('click', function (e) {
          e.stopPropagation();
          var idx = tab.getAttribute('data-qa-sg-tab');
          body.querySelectorAll('[data-qa-sg-tab]').forEach(function (t) { t.classList.remove('active'); });
          body.querySelectorAll('[data-qa-sg-table]').forEach(function (t) { t.classList.remove('active'); });
          tab.classList.add('active');
          var table = body.querySelector('[data-qa-sg-table="' + idx + '"]');
          if (table) table.classList.add('active');
        });
      });
      return;
    }
    if (typeof raw === 'string' && raw) {
      body.innerHTML = '<pre class="qa-sg__text">' + esc(raw) + '</pre>';
      return;
    }
    body.innerHTML = '<div class="qa-sg__empty"><p>Este produto ainda não possui tabela de medidas.</p></div>';
  }

  function closeQaSizeGuide(animated) {
    var wrap = getQaSg();
    if (!wrap) return;
    if (!wrap.classList.contains('open')) {
      wrap.classList.remove('closing');
      wrap.setAttribute('aria-hidden', 'true');
      return;
    }
    if (animated === false || wrap.classList.contains('closing')) {
      wrap.classList.remove('open', 'closing');
      wrap.setAttribute('aria-hidden', 'true');
      return;
    }
    /* Vetor do centro do painel até o botão Tabela de Medidas (entra no botão) */
    try {
      var panel = wrap.querySelector('.qa-sg__panel');
      var btn = drawer.querySelector('[data-qa-size-guide]');
      if (panel && btn) {
        var pr = panel.getBoundingClientRect();
        var br = btn.getBoundingClientRect();
        var dx = (br.left + br.width / 2) - (pr.left + pr.width / 2);
        var dy = (br.top + br.height / 2) - (pr.top + pr.height / 2);
        var sc = Math.min(0.18, Math.max(0.03, Math.min(br.width / pr.width, br.height / pr.height)));
        if (!isFinite(sc) || sc <= 0) sc = 0.06;
        panel.style.setProperty('--qa-dx', dx.toFixed(1) + 'px');
        panel.style.setProperty('--qa-dy', dy.toFixed(1) + 'px');
        panel.style.setProperty('--qa-scale', sc.toFixed(3));
      }
    } catch (e) {}
    wrap.classList.add('closing');
    setTimeout(function () {
      wrap.classList.remove('open', 'closing');
      wrap.setAttribute('aria-hidden', 'true');
    }, 360);
  }

  /* Bottom-sheet: segue o dedo ao puxar p/ baixo (fecha) ou solta e volta */
  var dragStartY = 0, dragStartX = 0, dragDy = 0, draggingSheet = false;
  var dragLastY = 0, dragLastT = 0, dragVel = 0;
  function qaSheetDragBlocked() {
    var sg = getQaSg();
    return !!(sg && sg.classList.contains('open'));
  }
  drawer.addEventListener('touchstart', function (e) {
    if (e.touches.length !== 1) return;
    dragStartY = e.touches[0].clientY;
    dragStartX = e.touches[0].clientX;
    dragDy = 0; draggingSheet = false; dragVel = 0;
    dragLastY = dragStartY; dragLastT = Date.now();
  }, { passive: true });
  drawer.addEventListener('touchmove', function (e) {
    if (e.touches.length !== 1 || qaSheetDragBlocked()) return;
    var y = e.touches[0].clientY, x = e.touches[0].clientX;
    var dy = y - dragStartY, dx = x - dragStartX;
    var now = Date.now();
    dragVel = (y - dragLastY) / Math.max(1, now - dragLastT);
    dragLastY = y; dragLastT = now;
    if (!draggingSheet) {
      /* Só puxa a lâmina se estiver no topo e o gesto for p/ baixo e vertical */
      if (drawer.scrollTop <= 0 && dy > 10 && Math.abs(dy) > Math.abs(dx) * 1.5) {
        draggingSheet = true;
        drawer.classList.add('dragging');
      } else return;
    }
    dragDy = Math.max(0, dy);
    drawer.style.transform = 'translateY(' + dragDy + 'px)';
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  function qaSheetDragEnd() {
    if (!draggingSheet) return;
    draggingSheet = false;
    drawer.classList.remove('dragging');
    if (dragDy > 110 || (dragVel > 0.45 && dragDy > 40)) {
      /* Solta e fecha: desliza até sair da tela e depois limpa */
      drawer.style.transform = 'translateY(100%)';
      setTimeout(closeQuickAdd, 360);
    } else {
      /* Solta cedo: volta (snap back) */
      drawer.style.transform = '';
    }
    dragDy = 0;
  }
  drawer.addEventListener('touchend', qaSheetDragEnd);
  drawer.addEventListener('touchcancel', function () {
    draggingSheet = false;
    drawer.classList.remove('dragging');
    drawer.style.transform = '';
    dragDy = 0;
  });

});
