// src/services/public.service.js
// ✅ COPY-PASTE FINAL COMPLETO
// - /public/categories => SOLO categorías PADRE (categories.parent_id IS NULL)
// - /public/subcategories => tabla subcategories
// - Filtro correcto por subcategory_id
// - strict_search + exclude_terms
// - Branding público + Config pagos
// - ✅ Producto individual devuelve MÚLTIPLES IMÁGENES (product_images)
// - ✅ stock_by_branch en catálogo y producto (para validar pickup antes de pagar)
// - ✅ getProductMedia(product_id) SIN branch_id (para ProductCard gallery en grilla sin 401)
// - ✅ FIX: filtros catálogo (brands/model/sort)
// - ✅ FIX CRÍTICO: NO usar tabla inexistente "stock" -> usar v_stock_by_branch_product

const { sequelize } = require("../models");
const searchService = require("./search.service");

// Regla de la tienda (2026-12-08, pedido del usuario): ningun producto es
// publico si no tiene al menos una imagen. Se aplica en cada consulta publica
// (catalogo, sugerencias, detalle); el POS y el backoffice no la usan.
const CON_IMAGEN_VC = `EXISTS (
  SELECT 1 FROM product_images pi_r
  WHERE pi_r.product_id = vc.product_id
    AND TRIM(COALESCE(pi_r.url, '')) <> ''
)`;

const ESC = "!";
function escLike(s) {
  return String(s ?? "").replace(/[!%_]/g, (m) => ESC + m);
}

// ── Sinónimos MySQL: cuando Meilisearch no está disponible ───────────────────
// Dado un término, devuelve todos los términos equivalentes (incluyendo el original)
const MYSQL_SYNONYMS = {
  "celular":     ["celular", "smartphone", "movil", "telefono", "celu"],
  "celu":        ["celu", "celular", "smartphone", "movil", "telefono"],
  "telefono":    ["telefono", "celular", "smartphone", "movil", "celu"],
  "smartphone":  ["smartphone", "celular", "movil", "telefono"],
  "movil":       ["movil", "celular", "smartphone", "telefono"],
  "auricular":   ["auricular", "auriculares", "headset", "headphones", "audifonos", "fono", "cascos"],
  "auriculares": ["auriculares", "auricular", "headset", "headphones", "audifonos", "fono"],
  "fono":        ["fono", "auricular", "auriculares", "audifonos", "headset"],
  "audifonos":   ["audifonos", "auricular", "auriculares", "headset"],
  "headset":     ["headset", "auricular", "auriculares", "audifonos"],
  "parlante":    ["parlante", "parlantes", "speaker", "bocina", "altavoz"],
  "parlantes":   ["parlantes", "parlante", "speaker", "bocina", "altavoz"],
  "speaker":     ["speaker", "parlante", "parlantes", "bocina", "altavoz"],
  "bocina":      ["bocina", "parlante", "parlantes", "speaker"],
  "notebook":    ["notebook", "laptop", "portatil"],
  "laptop":      ["laptop", "notebook", "portatil"],
  "tele":        ["tele", "television", "televisor", "tv"],
  "television":  ["television", "televisor", "tv", "tele"],
  "televisor":   ["televisor", "television", "tv", "tele"],
  "tv":          ["tv", "television", "televisor", "tele"],
  "cargador":    ["cargador", "cargadores", "charger"],
  "cargadores":  ["cargadores", "cargador", "charger"],
  "cable":       ["cable", "cables"],
  "cables":      ["cables", "cable"],
  "mouse":       ["mouse", "raton"],
  "raton":       ["raton", "mouse"],
  "teclado":     ["teclado", "keyboard"],
  "keyboard":    ["keyboard", "teclado"],
  "bluetooth":   ["bluetooth", "inalambrico", "wireless", "bt"],
  "inalambrico": ["inalambrico", "bluetooth", "wireless"],
  "wireless":    ["wireless", "inalambrico", "bluetooth"],
  "bateria":     ["bateria", "batería", "battery", "pila"],
  "batería":     ["batería", "bateria", "battery", "pila"],
  "tablet":      ["tablet", "tableta"],
  "tableta":     ["tableta", "tablet"],
  "funda":       ["funda", "cover", "estuche", "carcasa"],
  "carcasa":     ["carcasa", "funda", "cover", "estuche"],
  "camara":      ["camara", "cámara", "camera"],
  "cámara":      ["cámara", "camara", "camera"],
  "joystick":    ["joystick", "gamepad", "control", "mando"],
  "gamepad":     ["gamepad", "joystick", "control", "mando"],
};

// Stop words para ignorar en la búsqueda (palabras sin valor semántico)
const MYSQL_STOP_WORDS = new Set([
  "de","para","con","el","la","los","las","un","una","y","en","del","al",
  "por","que","se","su","sus","lo","le","a","o","e","al","como","mas",
]);

// Descompone la query en grupos de sinónimos por palabra.
// "camara ip" → [ ["camara","cámara","camera"], ["ip"] ]
// "cargador telefono" → [ ["cargador","cargadores","charger"], ["celular","smartphone",...] ]
// La búsqueda aplica AND entre grupos y OR dentro de cada grupo.
function expandQueryGroups(rawQ) {
  const words = String(rawQ || "")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !MYSQL_STOP_WORDS.has(w));

  if (!words.length) return [[rawQ.toLowerCase().trim()]];

  return words.map((w) => {
    const syns = MYSQL_SYNONYMS[w];
    return syns ? [...new Set([w, ...syns])] : [w];
  });
}

// Construye cláusulas WHERE y rellena repl.
// Devuelve el string SQL con los grupos AND/OR.
function buildSearchWhere(groups, fields, repl, ESC) {
  const andClauses = [];

  for (let gi = 0; gi < groups.length; gi++) {
    const orClauses = [];
    for (let si = 0; si < groups[gi].length; si++) {
      const key = `qg${gi}_s${si}`;
      repl[key] = `%${escLike(groups[gi][si])}%`;
      const fieldClauses = fields.map(
        (f) => `LOWER(COALESCE(${f},'')) LIKE :${key} ESCAPE '${ESC}'`
      );
      orClauses.push(`(${fieldClauses.join(" OR ")})`);
    }
    andClauses.push(`(${orClauses.join(" OR ")})`);
  }

  return andClauses.join(" AND ");
}

function toBoolLike(v, d = false) {
  if (v === undefined || v === null || v === "") return d;
  if (v === true || v === 1 || v === "1") return true;
  if (v === false || v === 0 || v === "0") return false;
  const s = String(v).toLowerCase().trim();
  if (["true", "yes", "si"].includes(s)) return true;
  if (["false", "no"].includes(s)) return false;
  return d;
}

function toInt(v, d = 0) {
  const n = parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) ? n : d;
}

function toStr(v) {
  const s = String(v ?? "").trim();
  return s.length ? s : "";
}

function csvList(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  return String(v ?? "")
    .split(",")
    .map((x) => String(x).trim())
    .filter(Boolean);
}

// =========================
// ✅ stock_by_branch usando VIEW REAL
// v_stock_by_branch_product(branch_id, product_id, qty)
// =========================
async function getStockByBranchMap(productIds = []) {
  const ids = Array.from(new Set((productIds || []).map((x) => Number(x)).filter(Boolean)));
  if (!ids.length) return {};

  const [rows] = await sequelize.query(
    `
    SELECT
      vs.product_id,
      vs.branch_id,
      b.name AS branch_name,
      CAST(COALESCE(vs.qty, 0) AS SIGNED) AS qty
    FROM v_stock_by_branch_product vs
    INNER JOIN branches b
      ON b.id = vs.branch_id
     AND b.is_active = 1
    WHERE vs.product_id IN (:ids)
    ORDER BY vs.product_id ASC, b.name ASC
    `,
    { replacements: { ids } }
  );

  const map = {};
  for (const r of rows || []) {
    const pid = Number(r.product_id || 0);
    const bid = Number(r.branch_id || 0);
    const qty = Number(r.qty || 0);
    if (!pid || !bid) continue;
    if (!map[pid]) map[pid] = [];
    map[pid].push({
      branch_id: bid,
      branch_name: String(r.branch_name || "").trim() || `Sucursal ${bid}`,
      qty,
    });
  }

  return map;
}

module.exports = {
  CON_IMAGEN_VC,

  async listCategories() {
    const [rows] = await sequelize.query(`
      SELECT id, name, parent_id
      FROM categories
      WHERE is_active = 1
        AND parent_id IS NULL
      ORDER BY name ASC
    `);
    return rows || [];
  },

  async listSubcategories({ category_id }) {
    const cid = toInt(category_id, 0);
    if (!cid) return [];

    const [rows] = await sequelize.query(
      `
      SELECT id, name, category_id
      FROM subcategories
      WHERE is_active = 1
        AND category_id = :category_id
      ORDER BY name ASC
      `,
      { replacements: { category_id: cid } }
    );
    return rows || [];
  },

  async listBranches() {
    const [rows] = await sequelize.query(`
      SELECT
        id,
        name,
        code,
        address,
        city,
        province,
        latitude,
        longitude,
        phone,
        hours,
        maps_url
      FROM branches
      WHERE is_active = 1
      ORDER BY name ASC
    `);
    return rows || [];
  },

  // =========================
  // Catálogo público
  // =========================
  async listCatalog(params) {
    // ── Meilisearch primero ──────────────────────────────────────────────────
    // Solo cuando hay término de búsqueda; el browse por categoría/filtros
    // sigue en MySQL para mantener el stock_qty en tiempo real.
    if (searchService.isConfigured() && params.search && String(params.search).trim().length >= 2) {
      try {
        const brandsArr = csvList(params.brands);
        const baseParams = {
          branch_id:   toInt(params.branch_id),
          category_id: toInt(params.category_id, 0) || null,
          brands:      brandsArr,
          price_min:   params.price_min ?? null,
          price_max:   params.price_max ?? null,
          sort:        toStr(params.sort),
          page:        toInt(params.page, 1),
          limit:       toInt(params.limit, 24),
        };

        const originalQ = String(params.search).trim();
        let msResult = await searchService.searchCatalog({ ...baseParams, q: originalQ, require_image: true });
        let usedQ = originalQ;

        // ── Multi-pass: si 0 resultados, reducir la query palabra a palabra ──
        // "cargador celular" → "cargador" → muestra cargadores
        // "parlante xiaomi rojo" → "parlante xiaomi" → "parlante"
        if (msResult.total === 0) {
          const words = originalQ.split(/\s+/).filter(Boolean);
          for (let drop = 1; drop < words.length; drop++) {
            // probar quitando de atrás hacia adelante
            const reducedQ = words.slice(0, words.length - drop).join(" ");
            if (reducedQ.length < 2) break;
            const retry = await searchService.searchCatalog({ ...baseParams, q: reducedQ, page: 1, require_image: true });
            if (retry.total > 0) {
              msResult = retry;
              usedQ = reducedQ;
              break;
            }
          }
        }

        // Enriquecer con stock_by_branch
        const productIds = msResult.items.map((it) => Number(it.product_id || 0)).filter(Boolean);
        const stockMap = productIds.length ? await getStockByBranchMap(productIds) : {};
        for (const it of msResult.items) {
          it.stock_by_branch = stockMap[Number(it.product_id)] || [];
        }

        const lim = Math.min(100, Math.max(1, toInt(params.limit, 24)));
        const pg  = Math.max(1, toInt(params.page, 1));
        const total = msResult.total;
        return {
          items:         msResult.items,
          page:          pg,
          limit:         lim,
          total,
          pages:         total ? Math.ceil(total / lim) : 0,
          brandsFacet:   msResult.brandsFacet || [],
          catsFacet:     msResult.catsFacet   || [],
          relaxed_query: usedQ !== originalQ ? usedQ : null,  // frontend puede mostrar "Resultados para X"
          _source:       "meilisearch",
        };
      } catch (e) {
        console.error("⚠️  [Meilisearch] listCatalog ERROR:", e.message, e.cause?.message || "");
      }
    }

    // ── MySQL fallback ───────────────────────────────────────────────────────
    const mysqlResult = await this._listCatalogMySQL(params);

    // Multi-pass MySQL: si 0 resultados con query multi-palabra, reintentar quitando palabras
    if (mysqlResult.total === 0 && params.search) {
      const words = String(params.search).trim().split(/\s+/).filter(Boolean);
      if (words.length > 1) {
        for (let drop = 1; drop < words.length; drop++) {
          const reducedQ = words.slice(0, words.length - drop).join(" ");
          if (reducedQ.length < 2) break;
          const retry = await this._listCatalogMySQL({ ...params, search: reducedQ });
          if (retry.total > 0) {
            return { ...retry, relaxed_query: reducedQ };
          }
        }
      }
    }

    return mysqlResult;
  },

  async _listCatalogMySQL({
    branch_id,
    search,
    category_id,
    subcategory_id,
    include_children,
    in_stock,
    page,
    limit,
    strict_search,
    exclude_terms,
    brands,
    model,
    sort,
    price_min,
    price_max,
    promo,
  }) {
    // Cuando se filtra por promociones, queremos mostrar productos en promo
    // de TODAS las sucursales (un producto por id, sin importar branch).
    // Sino, filtrar por la branch del shop.
    const promoModeFilter = String(promo || "").toLowerCase().trim();
    const isPromoQuery = promoModeFilter === "active" || promoModeFilter === "any";

    const where = ["vc.is_active = 1", CON_IMAGEN_VC];
    if (!isPromoQuery) where.unshift("vc.branch_id = :branch_id");

    const lim = Math.min(100, Math.max(1, toInt(limit, 24)));
    const pg = Math.max(1, toInt(page, 1));

    const repl = {
      branch_id: toInt(branch_id),
      limit: lim,
      offset: (pg - 1) * lim,
    };

    const cid = toInt(category_id, 0);
    const sid = toInt(subcategory_id, 0);
    const inc = toBoolLike(include_children, false);
    void inc;

    if (sid) {
      where.push("vc.subcategory_id = :subcategory_id");
      repl.subcategory_id = sid;

      if (cid) {
        where.push(`
          EXISTS (
            SELECT 1
            FROM subcategories s
            WHERE s.id = :subcategory_id
              AND s.category_id = :category_id
              AND s.is_active = 1
          )
        `);
        repl.category_id = cid;
      }
    } else if (cid) {
      where.push("vc.category_id = :category_id");
      repl.category_id = cid;
    }

    // ✅ stock filter (vc.stock_qty ya viene del view v_stock_by_branch_product)
    if (toBoolLike(in_stock, false)) {
      where.push("(vc.track_stock = 0 OR COALESCE(vc.stock_qty, 0) > 0)");
    }

    // ✅ Promociones (sólo "active" = is_promo + ventana vigente)
    const promoMode = String(promo || "").toLowerCase().trim();
    if (promoMode === "active") {
      where.push(
        `vc.is_promo = 1
         AND (vc.promo_starts_at IS NULL OR vc.promo_starts_at <= NOW())
         AND (vc.promo_ends_at   IS NULL OR vc.promo_ends_at   >= NOW())`
      );
    } else if (promoMode === "any") {
      where.push("vc.is_promo = 1");
    }

    // ✅ FIX: filtro por marcas (case-insensitive)
    const brandArr = csvList(brands).map((s) => s.toLowerCase());
    if (brandArr.length) {
      const keys = [];
      for (let i = 0; i < brandArr.length; i++) {
        const k = `b${i}`;
        repl[k] = brandArr[i];
        keys.push(`:${k}`);
      }
      where.push(`LOWER(COALESCE(vc.brand,'')) IN (${keys.join(",")})`);
    }

    // ✅ FIX: filtro por modelo exacto (case-insensitive)
    const m = toStr(model).toLowerCase();
    if (m) {
      repl.model = m;
      where.push(`LOWER(COALESCE(vc.model,'')) = :model`);
    }

    // exclude_terms
    const ex = toStr(exclude_terms)
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);

    for (let i = 0; i < ex.length; i++) {
      const term = ex[i].toLowerCase();
      const key = `ex${i}`;
      repl[key] = `%${escLike(term)}%`;

      where.push(`
        NOT (
          LOWER(COALESCE(vc.name,'')) LIKE :${key} ESCAPE '${ESC}'
          OR LOWER(COALESCE(vc.brand,'')) LIKE :${key} ESCAPE '${ESC}'
          OR LOWER(COALESCE(vc.model,'')) LIKE :${key} ESCAPE '${ESC}'
          OR LOWER(COALESCE(vc.category_name,'')) LIKE :${key} ESCAPE '${ESC}'
          OR LOWER(COALESCE(vc.subcategory_name,'')) LIKE :${key} ESCAPE '${ESC}'
        )
      `);
    }

    const q = toStr(search).toLowerCase();
    void strict_search;

    if (q.length) {
      repl.qExact = q;
      repl.qStart = `${escLike(q)}%`;

      const groups = expandQueryGroups(q);
      const fields = ["vc.name", "vc.brand", "vc.model", "vc.sku", "vc.barcode", "vc.code"];
      where.push(buildSearchWhere(groups, fields, repl, ESC));

      // Para ORDER BY de relevancia usamos la primera variante del primer grupo
      repl.q = `%${escLike(groups[0][0])}%`;
    }

    const whereSql = `WHERE ${where.join(" AND ")}`;

    // Sort — cuando hay búsqueda de texto usamos relevancia automática
    const s = toStr(sort);
    let orderSql;

    if (q.length && (!s || s === "relevance" || s === "newest")) {
      // Relevancia: nombre exacto (0) > empieza con (1) > contiene (2) > marca/etc (3)
      orderSql = `ORDER BY
        CASE
          WHEN LOWER(COALESCE(vc.name,'')) = :qExact                              THEN 0
          WHEN LOWER(COALESCE(vc.name,'')) LIKE :qStart ESCAPE '${ESC}'           THEN 1
          WHEN LOWER(COALESCE(vc.name,'')) LIKE :q      ESCAPE '${ESC}'           THEN 2
          ELSE 3
        END ASC,
        vc.product_id DESC`;
    } else if (s === "price_asc") {
      orderSql = "ORDER BY COALESCE(vc.price,0) ASC, vc.product_id DESC";
    } else if (s === "price_desc") {
      orderSql = "ORDER BY COALESCE(vc.price,0) DESC, vc.product_id DESC";
    } else if (s === "name_asc") {
      orderSql = "ORDER BY COALESCE(vc.name,'') ASC, vc.product_id DESC";
    } else {
      orderSql = "ORDER BY vc.product_id DESC";
    }

    // En modo promo (catálogo cross-branch) deduplicamos por product_id
    // tomando UNA fila representativa por producto (la de menor branch_id).
    // Sino dejamos la query estándar filtrada por branch_id.
    let itemsSql, countSql;
    if (isPromoQuery) {
      itemsSql = `
        SELECT vc.*
        FROM v_public_catalog vc
        INNER JOIN (
          SELECT product_id, MIN(branch_id) AS pick_branch
          FROM v_public_catalog vc
          ${whereSql}
          GROUP BY product_id
        ) g ON g.product_id = vc.product_id AND g.pick_branch = vc.branch_id
        ${orderSql}
        LIMIT :limit OFFSET :offset
      `;
      countSql = `
        SELECT COUNT(*) AS total FROM (
          SELECT vc.product_id
          FROM v_public_catalog vc
          ${whereSql}
          GROUP BY vc.product_id
        ) t
      `;
    } else {
      itemsSql = `
        SELECT vc.*
        FROM v_public_catalog vc
        ${whereSql}
        ${orderSql}
        LIMIT :limit OFFSET :offset
      `;
      countSql = `SELECT COUNT(*) AS total FROM v_public_catalog vc ${whereSql}`;
    }

    const [[countRow]] = await sequelize.query(countSql, { replacements: repl });
    const [itemsRaw] = await sequelize.query(itemsSql, { replacements: repl });

    const items = itemsRaw || [];
    const total = Number(countRow?.total || 0);

    // ✅ stock_by_branch para cada producto
    const productIds = items
      .map((it) => Number(it.product_id || it.id || 0))
      .filter(Boolean);

    const stockMap = productIds.length ? await getStockByBranchMap(productIds) : {};

    for (const it of items) {
      const pid = Number(it.product_id || it.id || 0);
      it.stock_by_branch = stockMap[pid] || [];
    }

    // ── is_kit + cantidad de componentes ────────────────────────────────────
    // La VIEW v_public_catalog es legacy y no trae is_kit, igual que en
    // getProduct. Sin esto el listado no puede distinguir un kit de un
    // producto suelto y la card no muestra su badge. Se resuelve con una
    // consulta extra sobre los ids de la pagina, sin tocar la vista.
    if (productIds.length) {
      try {
        const [kitRows] = await sequelize.query(
          `
          SELECT
            p.id                        AS product_id,
            p.is_kit                    AS is_kit,
            COUNT(pki.id)               AS kit_count
          FROM products p
          LEFT JOIN product_kit_items pki ON pki.kit_id = p.id
          WHERE p.id IN (:ids)
          GROUP BY p.id, p.is_kit
          `,
          { replacements: { ids: productIds } }
        );

        const kitMap = {};
        for (const r of kitRows || []) {
          kitMap[Number(r.product_id)] = {
            is_kit: Number(r.is_kit || 0) === 1 ? 1 : 0,
            kit_count: Number(r.kit_count || 0),
          };
        }

        for (const it of items) {
          const pid = Number(it.product_id || it.id || 0);
          const k = kitMap[pid];
          it.is_kit = k ? k.is_kit : 0;
          it.kit_items_count = k ? k.kit_count : 0;
        }
      } catch (e) {
        // Si la tabla o la columna todavia no existen, el listado sigue
        // andando: simplemente ningun item queda marcado como kit.
        for (const it of items) {
          it.is_kit = 0;
          it.kit_items_count = 0;
        }
      }
    }

    return {
      items,
      page: pg,
      limit: lim,
      total,
      pages: total ? Math.ceil(total / lim) : 0,
    };
  },

  // =========================
  // Autocompletado
  // =========================
  async listSuggestions({ branch_id, q, limit }) {
    const qq = String(q || "").trim();
    if (!qq.length) return [];

    // ── Meilisearch primero ──────────────────────────────────────────────────
    if (searchService.isConfigured() && qq.length >= 2) {
      try {
        return await searchService.searchSuggestions({
          branch_id: toInt(branch_id),
          q: qq,
          limit: Math.min(15, Math.max(1, toInt(limit, 8))),
          require_image: true,
        });
      } catch (e) {
        console.warn("⚠️  [Meilisearch] listSuggestions falló, usando MySQL:", e.message);
      }
    }

    // ── MySQL fallback ───────────────────────────────────────────────────────
    const suggestions = await this._listSuggestionsMySQL({ branch_id, q: qq, limit });
    if (suggestions.length) return suggestions;

    // Multi-pass: si 0 sugerencias, reintentar quitando palabras
    const words = qq.split(/\s+/).filter((w) => w.length >= 2 && !MYSQL_STOP_WORDS.has(w));
    if (words.length > 1) {
      for (let drop = 1; drop < words.length; drop++) {
        const reducedQ = words.slice(0, words.length - drop).join(" ");
        if (reducedQ.length < 2) break;
        const retry = await this._listSuggestionsMySQL({ branch_id, q: reducedQ, limit });
        if (retry.length) return retry;
      }
    }

    return [];
  },

  async _listSuggestionsMySQL({ branch_id, q, limit }) {
    const qq = String(q || "").trim().toLowerCase();
    if (!qq.length) return [];

    const where = ["vc.branch_id = :branch_id", "vc.is_active = 1", CON_IMAGEN_VC];

    const repl = {
      branch_id: toInt(branch_id),
      limit: Math.min(15, Math.max(1, toInt(limit, 8))),
    };

    repl.qExact = qq;
    repl.qStart = `${escLike(qq)}%`;

    const groups = expandQueryGroups(qq);
    const fields = ["vc.name", "vc.brand", "vc.model"];
    where.push(buildSearchWhere(groups, fields, repl, ESC));

    repl.q = `%${escLike(groups[0][0])}%`;

    const whereSql = `WHERE ${where.join(" AND ")}`;

    const [rows] = await sequelize.query(
      `
      SELECT
        vc.product_id,
        MAX(vc.name) AS name,
        MAX(vc.brand) AS brand,
        MAX(vc.model) AS model,
        MAX(vc.category_id) AS category_id,
        MAX(vc.category_name) AS category_name,
        MAX(vc.subcategory_id) AS subcategory_id,
        MAX(vc.subcategory_name) AS subcategory_name,
        MIN(vc.image_url) AS image_url
      FROM v_public_catalog vc
      ${whereSql}
      GROUP BY vc.product_id
      ORDER BY
        CASE
          WHEN LOWER(MAX(vc.name)) = :qExact                             THEN 0
          WHEN LOWER(MAX(vc.name)) LIKE :qStart ESCAPE '${ESC}'         THEN 1
          WHEN LOWER(MAX(vc.name)) LIKE :q      ESCAPE '${ESC}'         THEN 2
          ELSE 3
        END ASC,
        vc.product_id DESC
      LIMIT :limit
      `,
      { replacements: repl }
    );

    return rows || [];
  },

  // =========================
  // Producto individual (✅ con imágenes múltiples + stock_by_branch)
  // =========================
  async getProductById({ branch_id, product_id }) {
    const bid = toInt(branch_id, 0);
    const pid = toInt(product_id, 0);
    if (!bid || !pid) return null;

    const [rows] = await sequelize.query(
      `
      SELECT vc.*
      FROM v_public_catalog vc
      WHERE vc.branch_id = :branch_id
        AND vc.product_id = :product_id
        AND vc.is_active = 1
        AND ${CON_IMAGEN_VC}
      LIMIT 1
      `,
      { replacements: { branch_id: bid, product_id: pid } }
    );

    const item = rows?.[0] || null;
    if (!item) return null;

    const [imgs] = await sequelize.query(
      `
      SELECT id, url, sort_order
      FROM product_images
      WHERE product_id = :product_id
      ORDER BY sort_order ASC, id ASC
      `,
      { replacements: { product_id: pid } }
    );

    const images = (imgs || [])
      .map((r) => ({
        id: Number(r.id),
        url: String(r.url || "").trim(),
        sort_order: Number(r.sort_order || 0),
      }))
      .filter((x) => x.url);

    item.images = images;
    item.image_urls = images.map((x) => x.url);

    if (!String(item.image_url || "").trim() && item.image_urls.length) {
      item.image_url = item.image_urls[0];
    }

    const stockMap = await getStockByBranchMap([pid]);
    item.stock_by_branch = stockMap[pid] || [];

    // is_kit puede no estar en la VIEW v_public_catalog (legacy). Lo leemos
    // directo de products y lo merge-amos al item.
    try {
      const [pRows] = await sequelize.query(
        `SELECT is_kit FROM products WHERE id = :pid LIMIT 1`,
        { replacements: { pid } }
      );
      item.is_kit = Number(pRows?.[0]?.is_kit || 0) === 1 ? 1 : 0;
    } catch (e) {
      item.is_kit = 0;
    }

    // ── Kit / combo: si el producto es un kit, traemos componentes con su info
    if (Number(item.is_kit) === 1) {
      try {
        const [kitRows] = await sequelize.query(
          `
          SELECT
            pki.qty                        AS qty,
            pki.sort_order                 AS sort_order,
            p.id                           AS component_id,
            p.name                         AS name,
            p.sku                          AS sku,
            p.price_list                   AS price_list,
            p.price_discount               AS price_discount,
            (
              SELECT pi.url
              FROM product_images pi
              WHERE pi.product_id = p.id
              ORDER BY pi.sort_order ASC, pi.id ASC
              LIMIT 1
            )                              AS image_url
          FROM product_kit_items pki
          JOIN products p ON p.id = pki.component_id
          WHERE pki.kit_id = :kit_id
            AND p.is_active = 1
          ORDER BY pki.sort_order ASC, pki.id ASC
          `,
          { replacements: { kit_id: pid } }
        );
        item.kit_items = (kitRows || []).map((r) => ({
          component_id: Number(r.component_id),
          name: String(r.name || ""),
          sku: String(r.sku || ""),
          qty: Number(r.qty || 1),
          price_list: Number(r.price_list || 0),
          price_discount: Number(r.price_discount || 0),
          image_url: r.image_url || null,
        }));
      } catch (e) {
        // si la tabla aún no existe, devolvemos array vacío
        item.kit_items = [];
      }
    } else {
      item.kit_items = [];
    }

    return item;
  },

  // =========================
  // ✅ Media pública SIN branch_id (para cards / grillas sin 401)
  // =========================
  async getProductMedia({ product_id }) {
    const pid = toInt(product_id, 0);
    if (!pid) return null;

    const [pRows] = await sequelize.query(
      `
      SELECT id
      FROM products
      WHERE id = :product_id
        AND is_active = 1
      LIMIT 1
      `,
      { replacements: { product_id: pid } }
    );

    const exists = pRows?.[0] || null;
    if (!exists) return null;

    const [imgs] = await sequelize.query(
      `
      SELECT id, url, sort_order
      FROM product_images
      WHERE product_id = :product_id
      ORDER BY sort_order ASC, id ASC
      `,
      { replacements: { product_id: pid } }
    );

    const images = (imgs || [])
      .map((r) => ({
        id: Number(r.id),
        url: String(r.url || "").trim(),
        sort_order: Number(r.sort_order || 0),
      }))
      .filter((x) => x.url);

    const image_urls = images.map((x) => x.url);
    const image_url = image_urls[0] || "";

    return {
      product_id: pid,
      image_url,
      images,
      image_urls,
    };
  },

  async getShopBranding() {
    // Pedimos campos extendidos en cascada para mantener compat con DBs viejas.
    const CAMPOS = [
      "id, name, logo_url, logo_light_url, logo_dark_url, favicon_url, holiday_overlay_url, updated_at",
      "id, name, logo_url, favicon_url, holiday_overlay_url, updated_at",
      "id, name, logo_url, favicon_url, updated_at",
    ];
    let r = null;
    for (let i = 0; i < CAMPOS.length; i++) {
      try {
        const [rows] = await sequelize.query(
          `SELECT ${CAMPOS[i]} FROM shop_branding WHERE id = 1 LIMIT 1`
        );
        r = rows?.[0] || null;
        break;
      } catch (e) {
        if (i === CAMPOS.length - 1) throw e;
      }
    }

    if (!r) {
      return {
        name: "San Juan Tecnología",
        logo_url: "",
        logo_light_url: "",
        logo_dark_url: "",
        favicon_url: "",
        holiday_overlay_url: "",
        updated_at: new Date().toISOString(),
      };
    }

    return {
      name: r.name || "San Juan Tecnología",
      logo_url: r.logo_url || "",
      logo_light_url: r.logo_light_url || "",
      logo_dark_url: r.logo_dark_url || "",
      favicon_url: r.favicon_url || "",
      holiday_overlay_url: r.holiday_overlay_url || "",
      updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
    };
  },

  async getPaymentConfig() {
    try {
      const [rows] = await sequelize.query(`
        SELECT transfer_alias, transfer_cbu, transfer_holder
        FROM shop_branding
        WHERE id = 1
        LIMIT 1
      `);

      const r = rows?.[0] || null;

      const transfer = {
        alias: String(r?.transfer_alias || "").trim(),
        cbu: String(r?.transfer_cbu || "").trim(),
        holder: String(r?.transfer_holder || "").trim(),
      };

      const envTransfer = {
        alias: String(process.env.TRANSFER_ALIAS || "").trim(),
        cbu: String(process.env.TRANSFER_CBU || "").trim(),
        holder: String(process.env.TRANSFER_HOLDER || "").trim(),
      };

      const finalTransfer = transfer.alias || transfer.cbu || transfer.holder ? transfer : envTransfer;

      return {
        transfer: finalTransfer,
        mercadopago: { enabled: !!String(process.env.MP_ACCESS_TOKEN || "").trim() },
      };
    } catch (e) {
      return {
        transfer: {
          alias: String(process.env.TRANSFER_ALIAS || "").trim(),
          cbu: String(process.env.TRANSFER_CBU || "").trim(),
          holder: String(process.env.TRANSFER_HOLDER || "").trim(),
        },
        mercadopago: { enabled: !!String(process.env.MP_ACCESS_TOKEN || "").trim() },
      };
    }
  },
};
