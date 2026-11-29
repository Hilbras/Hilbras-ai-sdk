/**
 * @hilbras/agent — lightweight tool-argument schema validation
 *
 * v4.0.0 enforces that arguments produced by the model conform to the JSON
 * Schema declared by each tool before the tool is executed. This is a small,
 * dependency-free validator covering the JSON Schema subset tools actually
 * declare: object type, `required`, per-property `type`, `enum`, and numeric
 * bounds. Unknown keywords are ignored rather than rejected, so richer
 * schemas still work (they are simply less strictly checked here).
 */

export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
}

type JsonSchema = Record<string, unknown>;

/**
 * Maximum nesting depth validated before failing closed.
 *
 * Tool arguments come from model output, which an attacker can shape. Without
 * a bound, a deeply nested payload overflows the call stack and takes down the
 * agent loop (RangeError) instead of being rejected as bad input.
 */
const MAX_VALIDATION_DEPTH = 64;

/** Validate a value against the declared JSON Schema subset. */
export function validateAgainstSchema(value: unknown, schema: JsonSchema | undefined, path = "args"): SchemaValidationResult {
  const errors: string[] = [];
  validateNode(value, schema, path, 0, errors);
  return { valid: errors.length === 0, errors };
}

function validateNode(
  value: unknown,
  schema: JsonSchema | undefined,
  path: string,
  depth: number,
  errors: string[],
): void {
  if (depth > MAX_VALIDATION_DEPTH) {
    errors.push(`${path}: nesting deeper than ${MAX_VALIDATION_DEPTH} levels`);
    return;
  }
  if (!schema || typeof schema !== "object") return;

  const expectedType = schema.type;
  if (typeof expectedType === "string") {
    const actual = jsonType(value);
    if (actual !== expectedType && !(expectedType === "integer" && actual === "number")) {
      errors.push(`${path}: expected ${expectedType}, got ${actual}`);
      return;
    }
    if (expectedType === "integer" && typeof value === "number" && !Number.isInteger(value)) {
      errors.push(`${path}: expected integer`);
      return;
    }
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((option) => option === value)) {
    errors.push(`${path}: must be one of ${JSON.stringify(schema.enum)}`);
  }

  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      errors.push(`${path}: must be >= ${schema.minimum}`);
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      errors.push(`${path}: must be <= ${schema.maximum}`);
    }
  }

  if (expectedType === "object" && isRecord(value)) {
    const properties = isRecord(schema.properties) ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const key of required) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(`${path}.${key}: required`);
    }
    for (const key of Object.keys(properties)) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      const child = properties[key];
      validateNode(value[key], isRecord(child) ? child : undefined, `${path}.${key}`, depth + 1, errors);
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.prototype.hasOwnProperty.call(properties, key)) {
          errors.push(`${path}.${key}: additional property not allowed`);
        }
      }
    }
  }

  if (expectedType === "array" && Array.isArray(value) && isRecord(schema.items)) {
    const itemSchema = schema.items;
    value.forEach((item, index) => {
      validateNode(item, itemSchema, `${path}[${index}]`, depth + 1, errors);
    });
  }
}

function jsonType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return "number";
  if (typeof value === "object") return "object";
  return typeof value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
