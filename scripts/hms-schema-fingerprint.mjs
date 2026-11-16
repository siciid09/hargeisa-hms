import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

export const HMS_SCHEMA_FINGERPRINT_FORMAT = 'hms-schema-fingerprint/v1';
const SCHEMA = 'hms';

function value(row, key) {
  return Object.hasOwn(row, key) && row[key] !== undefined ? row[key] : null;
}

function stableObject(valueToSort) {
  if (Array.isArray(valueToSort)) return valueToSort.map(stableObject);
  if (!valueToSort || typeof valueToSort !== 'object') return valueToSort;
  return Object.fromEntries(Object.keys(valueToSort).sort().map((key) => [key, stableObject(valueToSort[key])]));
}

function normalizeSqlWhitespace(sql) {
  if (typeof sql !== 'string') return sql;
  let result = '';
  let pendingSpace = false;
  for (let index = 0; index < sql.length;) {
    const char = sql[index];
    if (/\s/.test(char)) {
      pendingSpace = true;
      index += 1;
      continue;
    }
    if (pendingSpace && result && !result.endsWith(' ')) result += ' ';
    pendingSpace = false;

    if (char === "'" || char === '"') {
      const quote = char;
      const escapeString = quote === "'" && /[eE]/.test(sql[index - 1] ?? '')
        && (index < 2 || !/[A-Za-z0-9_$]/.test(sql[index - 2]));
      const start = index++;
      while (index < sql.length) {
        if (sql[index] === quote) {
          if (sql[index + 1] === quote) { index += 2; continue; }
          index += 1;
          break;
        }
        if (escapeString && sql[index] === '\\' && index + 1 < sql.length) index += 2;
        else index += 1;
      }
      result += sql.slice(start, index);
      continue;
    }

    if (char === '$') {
      const delimiter = sql.slice(index).match(/^\$[A-Za-z_][A-Za-z_0-9]*\$|^\$\$/)?.[0];
      if (delimiter) {
        const end = sql.indexOf(delimiter, index + delimiter.length);
        const stop = end < 0 ? sql.length : end + delimiter.length;
        result += sql.slice(index, stop);
        index = stop;
        continue;
      }
    }

    if (char === '-' && sql[index + 1] === '-') {
      const end = sql.indexOf('\n', index + 2);
      index = end < 0 ? sql.length : end + 1;
      pendingSpace = true;
      continue;
    }
    if (char === '/' && sql[index + 1] === '*') {
      index += 2;
      let depth = 1;
      while (index < sql.length && depth > 0) {
        if (sql[index] === '/' && sql[index + 1] === '*') { depth += 1; index += 2; }
        else if (sql[index] === '*' && sql[index + 1] === '/') { depth -= 1; index += 2; }
        else index += 1;
      }
      pendingSpace = true;
      continue;
    }

    result += char;
    index += 1;
  }
  return result.trim();
}

function hasOuterParentheses(sql) {
  if (!sql.startsWith('(') || !sql.endsWith(')')) return false;
  let depth = 0;
  let quote = null;
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    if (quote) {
      if (char === quote) {
        if (sql[index + 1] === quote) index += 1;
        else quote = null;
      } else if (quote === "'" && char === '\\') index += 1;
      continue;
    }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === '(') depth += 1;
    if (char === ')') {
      depth -= 1;
      if (depth === 0 && index !== sql.length - 1) return false;
    }
  }
  return depth === 0;
}

function splitTopLevelKeyword(sql, keyword) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  let betweenPending = 0;
  for (let index = 0; index < sql.length;) {
    const char = sql[index];
    if (quote) {
      if (char === quote) {
        if (sql[index + 1] === quote) index += 2;
        else { quote = null; index += 1; }
      } else if (quote === "'" && char === '\\') index += 2;
      else index += 1;
      continue;
    }
    if (char === "'" || char === '"') { quote = char; index += 1; continue; }
    if (char === '$') {
      const delimiter = sql.slice(index).match(/^\$[A-Za-z_][A-Za-z_0-9]*\$|^\$\$/)?.[0];
      if (delimiter) {
        const end = sql.indexOf(delimiter, index + delimiter.length);
        index = end < 0 ? sql.length : end + delimiter.length;
        continue;
      }
    }
    if (char === '(' || char === '[') { depth += 1; index += 1; continue; }
    if (char === ')' || char === ']') { depth -= 1; index += 1; continue; }
    if (depth === 0 && /[A-Za-z_]/.test(char)) {
      const match = sql.slice(index).match(/^[A-Za-z_][A-Za-z_0-9$]*/)?.[0];
      const word = match.toUpperCase();
      if (keyword === 'AND' && word === 'BETWEEN') betweenPending += 1;
      if (word === keyword && (index === 0 || !/[A-Za-z_0-9$]/.test(sql[index - 1]))
        && (index + match.length === sql.length || !/[A-Za-z_0-9$]/.test(sql[index + match.length]))) {
        if (keyword === 'AND' && betweenPending > 0) betweenPending -= 1;
        else {
          parts.push(sql.slice(start, index).trim());
          start = index + match.length;
        }
      }
      index += match.length;
      continue;
    }
    index += 1;
  }
  if (parts.length) parts.push(sql.slice(start).trim());
  return parts;
}

function topLevelOperators(sql, operators) {
  const found = [];
  let depth = 0;
  let quote = null;
  for (let index = 0; index < sql.length;) {
    const char = sql[index];
    if (quote) {
      if (char === quote) {
        if (sql[index + 1] === quote) index += 2;
        else { quote = null; index += 1; }
      } else if (quote === "'" && char === '\\') index += 2;
      else index += 1;
      continue;
    }
    if (char === "'" || char === '"') { quote = char; index += 1; continue; }
    if (char === '$') {
      const delimiter = sql.slice(index).match(/^\$[A-Za-z_][A-Za-z_0-9]*\$|^\$\$/)?.[0];
      if (delimiter) {
        const end = sql.indexOf(delimiter, index + delimiter.length);
        index = end < 0 ? sql.length : end + delimiter.length;
        continue;
      }
    }
    if (char === '(' || char === '[') { depth += 1; index += 1; continue; }
    if (char === ')' || char === ']') { depth -= 1; index += 1; continue; }
    if (depth === 0) {
      const operator = operators.find((item) => sql.startsWith(item, index));
      if (operator) {
        const previous = sql.slice(0, index).trimEnd().at(-1) ?? '';
        if (!['::', '->', '->>', '#>', '#>>'].includes(operator)
          && !(['+', '-'].includes(operator) && (!previous || /[([,+*/%<>=]/.test(previous)))
          && !(operator === '=' && (previous === '<' || previous === '>' || previous === '!'))
          && !(operator === '>' && previous === '-')
          && !(operator === '<' && previous === '-')) {
          found.push({ index, operator });
          index += operator.length;
          continue;
        }
      }
    }
    index += 1;
  }
  return found;
}

function splitTopLevelComma(sql) {
  const positions = topLevelOperators(sql, [',']);
  if (!positions.length) return [sql.trim()];
  const parts = [];
  let start = 0;
  for (const part of positions) { parts.push(sql.slice(start, part.index).trim()); start = part.index + 1; }
  parts.push(sql.slice(start).trim());
  return parts;
}

function parseArithmeticExpression(raw) {
  let sql = raw.trim();
  while (hasOuterParentheses(sql)) sql = sql.slice(1, -1).trim();
  if (sql === '*') return { type: 'atom', value: '*' };
  const operators = topLevelOperators(sql, ['+', '-', '*', '/', '%']);
  if (!operators.length) {
    const call = sql.match(/^([A-Za-z_][A-Za-z_0-9$.]*)\(([\s\S]*)\)$/);
    if (call) return { type: 'call', name: call[1], args: splitTopLevelComma(call[2]).map(parseArithmeticExpression) };
    return { type: 'atom', value: normalizeSqlWhitespace(sql) };
  }
  const precedence = (operator) => ['+', '-'].includes(operator) ? 1 : 2;
  const lowest = Math.min(...operators.map((item) => precedence(item.operator)));
  const splitPoints = operators.filter((item) => precedence(item.operator) === lowest);
  let start = 0;
  let tree = parseArithmeticExpression(sql.slice(0, splitPoints[0].index));
  for (let index = 0; index < splitPoints.length; index += 1) {
    const split = splitPoints[index];
    start = split.index + split.operator.length;
    const end = splitPoints[index + 1]?.index ?? sql.length;
    tree = { type: 'binary', operator: split.operator, left: tree, right: parseArithmeticExpression(sql.slice(start, end)) };
  }
  return tree;
}

function renderArithmeticExpression(node, parentPrecedence = 0, rightOperand = false) {
  if (node.type === 'atom') return node.value;
  if (node.type === 'call') return `${node.name}(${node.args.map((argument) => renderArithmeticExpression(argument)).join(', ')})`;
  const precedence = ['+', '-'].includes(node.operator) ? 1 : 2;
  const left = renderArithmeticExpression(node.left, precedence, false);
  const right = renderArithmeticExpression(node.right, precedence, true);
  const expression = `${left} ${node.operator} ${right}`;
  return precedence < parentPrecedence || (rightOperand && precedence === parentPrecedence) ? `(${expression})` : expression;
}

function normalizeExpressionAtom(sql) {
  const comparisons = topLevelOperators(sql, ['>=', '<=', '<>', '!=', '=', '>', '<']);
  if (comparisons.length === 1) {
    const comparison = comparisons[0];
    const left = renderArithmeticExpression(parseArithmeticExpression(sql.slice(0, comparison.index)));
    const right = renderArithmeticExpression(parseArithmeticExpression(sql.slice(comparison.index + comparison.operator.length)));
    return `${left} ${comparison.operator} ${right}`;
  }
  return renderArithmeticExpression(parseArithmeticExpression(sql));
}

function parseBooleanExpression(raw) {
  let sql = raw.trim();
  while (hasOuterParentheses(sql)) sql = sql.slice(1, -1).trim();
  const disjunction = splitTopLevelKeyword(sql, 'OR');
  if (disjunction.length) return { type: 'or', items: disjunction.map(parseBooleanExpression) };
  const conjunction = splitTopLevelKeyword(sql, 'AND');
  if (conjunction.length) return { type: 'and', items: conjunction.map(parseBooleanExpression) };
  const atom = sql.replace(/(^|[\s(,])\((NULL|TRUE|FALSE|[+-]?\d+(?:\.\d+)?|[A-Za-z_][A-Za-z_0-9$]*|'(?:''|[^'])*')\)(?=\s*(?:::|[,)=<>!]|$))/gi, '$1$2');
  return { type: 'atom', value: normalizeExpressionAtom(atom) };
}

function renderBooleanExpression(node, parentType = null) {
  if (node.type === 'atom') return node.value;
  const separator = node.type === 'or' ? ' OR ' : ' AND ';
  const value = node.items.map((item) => renderBooleanExpression(item, node.type)).join(separator);
  return parentType === 'and' && node.type === 'or' ? `(${value})` : value;
}

function normalizeConstraintDefinition(sql) {
  const normalized = normalizeSqlWhitespace(sql);
  const match = normalized.match(/^CHECK\s*\(([\s\S]*)\)$/i);
  return match ? `CHECK (${renderBooleanExpression(parseBooleanExpression(match[1]))})` : normalized;
}

function normalizeTextArrayCasts(sql) {
  return sql.replace(/ARRAY\[([^\]]*)\](?:::text\[\])?/gi, (whole, content) => {
    const items = content.split(/,(?![^()]*\))/).map((item) => item.trim());
    if (!items.length || !items.every((item) => /^\([\s\S]*\)::text$/i.test(item))) return whole;
    const normalizedItems = items.map((item) => item.replace(/^\(([\s\S]*)\)::text$/i, '$1'));
    return `ARRAY[${normalizedItems.join(', ')}]::text[]`;
  });
}

function normalizeViewDefinition(sql) {
  let normalized = normalizeTextArrayCasts(normalizeSqlWhitespace(sql));
  normalized = normalized.replace(/\(\((ARRAY\[[^\]]*\])\)::text\[\]\)/gi, '($1::text[])');
  normalized = normalized.replace(/\(([A-Za-z_][A-Za-z_0-9$]*)\)::/g, '$1::');
  const clauses = [];
  let depth = 0;
  let quote = null;
  for (let index = 0; index < normalized.length;) {
    const char = normalized[index];
    if (quote) {
      if (char === quote) {
        if (normalized[index + 1] === quote) index += 2;
        else { quote = null; index += 1; }
      } else if (quote === "'" && char === '\\') index += 2;
      else index += 1;
      continue;
    }
    if (char === "'" || char === '"') { quote = char; index += 1; continue; }
    if (char === '(' || char === '[') { depth += 1; index += 1; continue; }
    if (char === ')' || char === ']') { depth -= 1; index += 1; continue; }
    if (/[A-Za-z_]/.test(char)) {
      const word = normalized.slice(index).match(/^[A-Za-z_][A-Za-z_0-9$]*/)?.[0];
      if (['WHERE', 'HAVING'].includes(word.toUpperCase())) clauses.push({ word: word.toUpperCase(), start: index, after: index + word.length, depth });
      index += word.length;
      continue;
    }
    index += 1;
  }
  const findClauseEnd = (start, baseDepth) => {
    let scanDepth = baseDepth;
    let scanQuote = null;
    for (let index = start; index < normalized.length;) {
      const char = normalized[index];
      if (scanQuote) {
        if (char === scanQuote) {
          if (normalized[index + 1] === scanQuote) index += 2;
          else { scanQuote = null; index += 1; }
        } else if (scanQuote === "'" && char === '\\') index += 2;
        else index += 1;
        continue;
      }
      if (char === "'" || char === '"') { scanQuote = char; index += 1; continue; }
      if (char === '(' || char === '[') { scanDepth += 1; index += 1; continue; }
      if (char === ')' || char === ']') {
        if (scanDepth === baseDepth) return index;
        scanDepth -= 1;
        index += 1;
        continue;
      }
      if (char === ';' && scanDepth === baseDepth) return index;
      if (scanDepth === baseDepth && /[A-Za-z_]/.test(char)) {
        const word = normalized.slice(index).match(/^[A-Za-z_][A-Za-z_0-9$]*/)?.[0].toUpperCase();
        if (['HAVING', 'LIMIT', 'OFFSET', 'FETCH', 'UNION', 'INTERSECT', 'EXCEPT', 'WINDOW', 'FOR'].includes(word)) return index;
        if (word === 'GROUP' || word === 'ORDER') {
          const following = normalized.slice(index + word.length).match(/^\s+BY\b/i);
          if (following) return index;
        }
        index += word.length;
        continue;
      }
      index += 1;
    }
    return normalized.length;
  };
  for (let index = clauses.length - 1; index >= 0; index -= 1) {
    const clause = clauses[index];
    const end = findClauseEnd(clause.after, clause.depth);
    let expression = normalized.slice(clause.after, end).trim();
    const canonicalExpression = renderBooleanExpression(parseBooleanExpression(expression));
    const suffix = normalized.slice(end);
    const spacing = suffix && !/^[;),\]]/.test(suffix) ? ' ' : '';
    normalized = `${normalized.slice(0, clause.start)}${clause.word} ${canonicalExpression}${spacing}${suffix}`;
  }
  return normalizeSqlWhitespace(normalized);
}

const FIELDS = {
  relations: ['name', 'object_type', 'persistence', 'rls_enabled', 'rls_forced'],
  columns: [
    'table', 'ordinal_position', 'name', 'data_type', 'udt_schema', 'udt_name', 'domain_schema', 'domain_name',
    'is_nullable', 'column_default', 'is_identity', 'identity_generation', 'is_generated', 'generation_expression',
    'character_maximum_length', 'numeric_precision', 'numeric_scale', 'datetime_precision',
  ],
  constraints: ['table', 'name', 'constraint_type', 'definition', 'deferrable', 'initially_deferred', 'validated'],
  indexes: ['table', 'name', 'unique', 'primary', 'valid', 'ready', 'definition', 'access_method'],
  sequences: ['name', 'data_type', 'start_value', 'min_value', 'max_value', 'increment_by', 'cycle', 'cache_size', 'owned_by_table', 'owned_by_column'],
  routines: ['name', 'routine_kind', 'arguments', 'return_type', 'language', 'volatility', 'strict', 'security_definer', 'leakproof', 'parallel', 'configuration', 'definition'],
  triggers: ['table', 'name', 'definition', 'enabled_state', 'function_schema', 'function_name', 'is_constraint_trigger', 'deferrable', 'initially_deferred'],
  views: ['name', 'definition'],
  materializedViews: ['name', 'definition'],
  policies: ['table', 'name', 'permissive', 'roles', 'command', 'using_expression', 'check_expression'],
};

const SORT_KEYS = {
  relations: ['name'], columns: ['table', 'ordinal_position', 'name'], constraints: ['table', 'name'],
  indexes: ['table', 'name'], sequences: ['name'], routines: ['name', 'arguments'],
  triggers: ['table', 'name'], views: ['name'], materializedViews: ['name'], policies: ['table', 'name'],
};

export function canonicalizeHmsSchema(snapshot) {
  const inventory = snapshot?.inventory ?? snapshot;
  const schemaName = typeof snapshot?.schema === 'string'
    ? snapshot.schema
    : inventory?.schema?.find((entry) => entry.name === SCHEMA)?.name;
  if (schemaName !== SCHEMA) throw new TypeError('HMS schema fingerprint input must be scoped to schema hms.');

  const canonical = {
    format: HMS_SCHEMA_FINGERPRINT_FORMAT,
    schema: SCHEMA,
  };
  for (const [category, fields] of Object.entries(FIELDS)) {
    // The runner-owned hms.schema_migrations ledger is verified separately by
    // hms-migration-runner.mjs and is excluded from the application-schema digest.
    // Exclude its table metadata and generated identity sequence only.
    const rows = (inventory[category] ?? []).filter((row) => {
      if (category === 'relations') {
        return row.name !== 'schema_migrations'
          && !(row.object_type === 'sequence' && row.name === 'schema_migrations_id_seq');
      }
      if (category === 'sequences') return row.owned_by_table !== 'schema_migrations';
      if (category === 'columns' || category === 'constraints' || category === 'indexes'
        || category === 'triggers' || category === 'policies') {
        return row.table !== 'schema_migrations';
      }
      return true;
    }).map((row) => {
      const projected = Object.fromEntries(fields.map((field) => [field, value(row, field)]));
      if (category === 'routines' && Array.isArray(projected.configuration)) projected.configuration = [...projected.configuration].sort();
      if (category === 'policies' && Array.isArray(projected.roles)) projected.roles = [...projected.roles].sort();
      if (category === 'constraints' && typeof projected.definition === 'string') {
        projected.definition = normalizeConstraintDefinition(projected.definition);
      }
      if (category === 'views' && typeof projected.definition === 'string') {
        projected.definition = normalizeViewDefinition(projected.definition);
      }
      for (const field of ['definition', 'column_default', 'generation_expression', 'using_expression', 'check_expression']) {
        if (typeof projected[field] === 'string') projected[field] = normalizeSqlWhitespace(projected[field]);
      }
      return projected;
    });
    const keys = SORT_KEYS[category];
    rows.sort((left, right) => {
      const a = keys.map((key) => String(left[key] ?? '')).join('\u0000');
      const b = keys.map((key) => String(right[key] ?? '')).join('\u0000');
      return a < b ? -1 : a > b ? 1 : 0;
    });
    canonical[category] = rows;
  }
  return stableObject(canonical);
}

export function canonicalHmsSchemaJson(snapshot) {
  return JSON.stringify(canonicalizeHmsSchema(snapshot));
}

export function fingerprintHmsSchema(snapshot) {
  return createHash('sha256').update(Buffer.from(canonicalHmsSchemaJson(snapshot), 'utf8')).digest('hex');
}

/** Collect only HMS PostgreSQL catalog structure. Caller must already be in READ ONLY. */
export async function captureHmsSchemaInventory(client) {
  const readOnly = await client.query("SELECT current_setting('transaction_read_only') AS value");
  if (readOnly.rows[0]?.value !== 'on') throw new Error('Schema fingerprint collection requires a READ ONLY transaction.');
  const schemaExists = await client.query('SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname=$1) AS exists', [SCHEMA]);
  if (schemaExists.rows[0]?.exists !== true) throw new Error('HMS schema hms is absent from the target database.');

  const queries = [
    () => client.query(`SELECT c.relname AS name,
      CASE c.relkind WHEN 'r' THEN 'ordinary_table' WHEN 'p' THEN 'partitioned_table' WHEN 'f' THEN 'foreign_table' WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view' WHEN 'S' THEN 'sequence' END AS object_type,
      c.relpersistence AS persistence, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=$1 AND c.relkind IN ('r','p','f','v','m','S') ORDER BY c.relname`, [SCHEMA]),
    () => client.query(`SELECT table_name AS "table", ordinal_position::integer AS ordinal_position, column_name AS name,
      data_type, udt_schema, udt_name, domain_schema, domain_name, is_nullable, column_default, is_identity,
      identity_generation, is_generated, generation_expression, character_maximum_length::integer AS character_maximum_length,
      numeric_precision::integer AS numeric_precision, numeric_scale::integer AS numeric_scale,
      datetime_precision::integer AS datetime_precision
      FROM information_schema.columns WHERE table_schema=$1 ORDER BY table_name,ordinal_position`, [SCHEMA]),
    () => client.query(`SELECT r.relname AS "table", con.conname AS name,
      CASE con.contype WHEN 'p' THEN 'primary_key' WHEN 'f' THEN 'foreign_key' WHEN 'u' THEN 'unique' WHEN 'c' THEN 'check' WHEN 'x' THEN 'exclusion' ELSE con.contype::text END AS constraint_type,
      pg_get_constraintdef(con.oid) AS definition, con.condeferrable AS deferrable,
      con.condeferred AS initially_deferred, con.convalidated AS validated
      FROM pg_constraint con JOIN pg_class r ON r.oid=con.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
      WHERE n.nspname=$1 ORDER BY r.relname,con.conname`, [SCHEMA]),
    () => client.query(`SELECT t.relname AS "table", i.relname AS name, x.indisunique AS "unique", x.indisprimary AS "primary",
      x.indisvalid AS valid, x.indisready AS ready, pg_get_indexdef(x.indexrelid) AS definition, am.amname AS access_method
      FROM pg_index x JOIN pg_class t ON t.oid=x.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_am am ON am.oid=i.relam
      WHERE n.nspname=$1 ORDER BY t.relname,i.relname`, [SCHEMA]),
    () => client.query(`SELECT s.sequencename AS name, s.data_type, s.start_value::text AS start_value,
      s.min_value::text AS min_value, s.max_value::text AS max_value, s.increment_by::text AS increment_by,
      s.cycle, s.cache_size::text AS cache_size, t.relname AS owned_by_table, a.attname AS owned_by_column
      FROM pg_sequences s JOIN pg_namespace ns ON ns.nspname=s.schemaname
      LEFT JOIN pg_class seq ON seq.relname=s.sequencename AND seq.relnamespace=ns.oid
      LEFT JOIN pg_depend d ON d.classid='pg_class'::regclass AND d.objid=seq.oid AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i')
      LEFT JOIN pg_class t ON t.oid=d.refobjid LEFT JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=d.refobjsubid
      WHERE s.schemaname=$1 ORDER BY s.sequencename`, [SCHEMA]),
    () => client.query(`SELECT p.proname AS name, p.prokind::text AS routine_kind, pg_get_function_arguments(p.oid) AS arguments,
      pg_get_function_result(p.oid) AS return_type, l.lanname AS language, p.provolatile::text AS volatility,
      p.proisstrict AS strict, p.prosecdef AS security_definer, p.proleakproof AS leakproof, p.proparallel::text AS parallel,
      p.proconfig AS configuration, pg_get_functiondef(p.oid) AS definition
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
      WHERE n.nspname=$1 AND p.prokind IN ('f','p') ORDER BY p.proname,arguments`, [SCHEMA]),
    () => client.query(`SELECT r.relname AS "table", t.tgname AS name, pg_get_triggerdef(t.oid) AS definition,
      t.tgenabled::text AS enabled_state, pn.nspname AS function_schema, p.proname AS function_name,
      (t.tgconstraint <> 0) AS is_constraint_trigger, t.tgdeferrable AS deferrable, t.tginitdeferred AS initially_deferred
      FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid JOIN pg_namespace n ON n.oid=r.relnamespace
      JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
      WHERE n.nspname=$1 AND NOT t.tgisinternal ORDER BY r.relname,t.tgname`, [SCHEMA]),
    () => client.query(`SELECT c.relname AS name, pg_get_viewdef(c.oid) AS definition
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='v' ORDER BY c.relname`, [SCHEMA]),
    () => client.query(`SELECT c.relname AS name, pg_get_viewdef(c.oid) AS definition
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='m' ORDER BY c.relname`, [SCHEMA]),
    () => client.query(`SELECT c.relname AS "table", p.polname AS name, p.polpermissive AS permissive,
      ARRAY(SELECT CASE WHEN roles.role_oid=0 THEN 'PUBLIC' ELSE pg_get_userbyid(roles.role_oid) END FROM unnest(p.polroles) AS roles(role_oid) ORDER BY 1) AS roles,
      p.polcmd::text AS command, pg_get_expr(p.polqual,p.polrelid) AS using_expression,
      pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression
      FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=$1 ORDER BY c.relname,p.polname`, [SCHEMA]),
  ];
  const results = [];
  for (const query of queries) results.push(await query());
  const [relations, columns, constraints, indexes, sequences, routines, triggers, views, materializedViews, policies] = results;

  return {
    schema: SCHEMA,
    inventory: {
      schema: [{ name: SCHEMA }],
      relations: relations.rows,
      columns: columns.rows,
      constraints: constraints.rows,
      indexes: indexes.rows,
      sequences: sequences.rows,
      routines: routines.rows,
      triggers: triggers.rows,
      views: views.rows,
      materializedViews: materializedViews.rows,
      policies: policies.rows,
    },
  };
}

/** Fingerprint a live HMS schema under a transaction that cannot write. */
export async function fingerprintDatabaseSchema(client) {
  await client.query('BEGIN TRANSACTION READ ONLY');
  try {
    const inventory = await captureHmsSchemaInventory(client);
    return fingerprintHmsSchema(inventory);
  } finally {
    await client.query('ROLLBACK');
  }
}

export async function readSchemaCapture(file) {
  const raw = await readFile(file);
  return JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
}

function isLoopback(host) {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

async function runLocalReplayCli(argv) {
  const captureArg = argv.find((arg) => arg.startsWith('--capture='))?.slice('--capture='.length);
  const localArg = argv.includes('--compare-local-replay');
  if (!captureArg || !localArg) {
    console.error('Usage: node scripts/hms-schema-fingerprint.mjs --capture=<approved-capture.json> --compare-local-replay');
    return 2;
  }
  const rawUrl = process.env.HMS_LOCAL_REPLAY_DATABASE_URL;
  if (!rawUrl) throw new Error('HMS_LOCAL_REPLAY_DATABASE_URL must explicitly identify the disposable local replay.');
  const url = new URL(rawUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !isLoopback(url.hostname)) throw new Error('Local replay fingerprinting accepts loopback PostgreSQL only.');
  if (decodeURIComponent(url.pathname.slice(1)) !== 'hms_baseline_replay') throw new Error('Fingerprint comparison is restricted to the existing hms_baseline_replay database.');
  const capture = await readSchemaCapture(path.resolve(captureArg));
  const client = new pg.Client({ connectionString: rawUrl, ssl: false, connectionTimeoutMillis: 4000 });
  await client.connect();
  let local;
  let identity;
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    const result = await client.query(`SELECT current_database() AS database, current_user AS user,
      current_setting('server_version') AS server_version, inet_server_addr()::text AS address,
      inet_server_port() AS port, current_setting('transaction_read_only') AS read_only`);
    identity = result.rows[0];
    if (identity.database !== decodeURIComponent(url.pathname.slice(1)) || identity.port !== Number(url.port || 5432)
      || identity.read_only !== 'on' || !isLoopback(identity.address?.split('/')[0] ?? '')) {
      throw new Error('Local replay identity or read-only guard did not match the configured loopback endpoint.');
    }
    local = await captureHmsSchemaInventory(client);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
  const referenceDigest = fingerprintHmsSchema(capture);
  const localDigest = fingerprintHmsSchema(local);
  console.log(JSON.stringify({
    format: HMS_SCHEMA_FINGERPRINT_FORMAT,
    identity,
    referenceSha256: referenceDigest,
    localReplaySha256: localDigest,
    match: referenceDigest === localDigest,
    objectCounts: Object.fromEntries(Object.keys(FIELDS).map((name) => [name, { reference: capture.inventory[name]?.length ?? 0, localReplay: local.inventory[name]?.length ?? 0 }])),
  }, null, 2));
  return referenceDigest === localDigest ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runLocalReplayCli(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(`HMS schema fingerprint refused or failed: ${error.message}`);
    process.exitCode = 1;
  });
}
