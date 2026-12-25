/* Model output is untrusted: allow only advertised tools and typed arguments. */
(function () {
  'use strict';
  function valid(value, schema, depth) {
    if (!schema || depth > 16) return false;
    if (schema.enum && !schema.enum.includes(value)) return false;
    if (schema.type === 'object') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      const properties = schema.properties || {};
      if ((schema.required || []).some(k => !Object.hasOwn(value, k))) return false;
      return Object.keys(value).every(k => Object.hasOwn(properties, k) && valid(value[k], properties[k], depth + 1));
    }
    if (schema.type === 'array') return Array.isArray(value) && value.length <= 1000 && value.every(v => valid(v, schema.items, depth + 1));
    if (schema.type === 'string') return typeof value === 'string' && value.length <= 20000;
    if (schema.type === 'boolean') return typeof value === 'boolean';
    if (schema.type === 'number' || schema.type === 'integer') return typeof value === 'number' && Number.isFinite(value) && (schema.type !== 'integer' || Number.isInteger(value)) && (schema.minimum === undefined || value >= schema.minimum) && (schema.maximum === undefined || value <= schema.maximum);
    return false;
  }
  window.AopValidateTool = function (name, args, tools) {
    const tool = tools.find(t => t.type === 'function' && t.function?.name === name);
    if (!tool || !valid(args, tool.function.parameters, 0)) throw new Error('ابزار یا ورودی پیشنهادی AI معتبر نیست؛ عملیاتی اجرا نشد.');
  };
})();
