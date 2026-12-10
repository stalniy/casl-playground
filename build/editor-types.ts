import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';
import { normalizePath, type Plugin } from 'vite';

const environments = {
  drizzle: { 'drizzle-orm/sqlite-core': '*', 'drizzle-orm': ['sql'] },
  typeorm: { typeorm: '*' },
  mikro: { '@mikro-orm/sql-js': ['EntitySchema', 'defineEntity'] },
  sequelize: { sequelize: ['Sequelize', 'DataTypes', 'Model'] },
  objection: { objection: ['Model'], knex: [] },
  policy: { '@casl/ability': ['Ability', 'createMongoAbility'] },
} as const;

export function editorTypes(): Plugin {
  const prefix = 'virtual:playground-types/';
  const compilerOptions: ts.CompilerOptions = {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    types: [],
  };
  const entryFile = resolve('src/components/ability-editor.ts');
  const virtualRoot = 'file:///casl-editor/types/';
  const resolutionCache = ts.createModuleResolutionCache(process.cwd(), path => path, compilerOptions);

  return {
    name: 'playground-editor-types',
    resolveId(id) {
      if (id.startsWith(prefix)) return '\0' + id;
    },
    load(id) {
      if (!id.startsWith('\0' + prefix)) return;
      const environment = id.slice(prefix.length + 1) as keyof typeof environments;
      const files: Record<string, string> = {};
      const bindings: string[] = [];
      const declarations: string[] = [];

      function include(path: string) {
        const uri = virtualRoot + normalizePath(relative(process.cwd(), path));
        if (Object.hasOwn(files, uri)) return;
        const source = ts.sys.readFile(path)!;
        files[uri] = source;
        const references = ts.preProcessFile(source, true, true);
        let rewritten = source;
        for (const reference of [...references.importedFiles].sort((a, b) => b.pos - a.pos)) {
          const dependency = declarationPath(reference.fileName, path);
          if (!dependency) continue;
          include(dependency);
          const specifier = normalizePath(relative(dirname(path), dependency));
          const local = specifier.startsWith('.') ? specifier : './' + specifier;
          // preProcessFile reports the opening quote as the start of the module name.
          rewritten = rewritten.slice(0, reference.pos + 1) + local + rewritten.slice(reference.end + 1);
        }
        files[uri] = rewritten;
      }

      function declarationPath(name: string, from: string) {
        const file = ts.resolveModuleName(name, from, compilerOptions, ts.sys, resolutionCache).resolvedModule;
        return file && /\.d\.[cm]?ts$/.test(file.resolvedFileName) ? file.resolvedFileName : undefined;
      }

      for (const [module, selection] of Object.entries(environments[environment])) {
        const path = declarationPath(module, entryFile);
        if (!path) throw new Error(`Missing editor declarations for ${module}`);
        include(path);
        const specifier = JSON.stringify('../types/' + normalizePath(relative(process.cwd(), path)));
        const names: readonly string[] = selection === '*' ? exportedValues(path, compilerOptions) : selection;
        bindings.push(...names);
        if (names.length) declarations.push(`export { ${names.join(', ')} } from ${specifier};`);
        if (environment === 'policy') {
          declarations.push(`import { Ability, createMongoAbility, type AbilityOptionsOf, type MongoAbility, type AnyAbility } from ${specifier};`);
        }
        if (environment === 'sequelize') {
          bindings.push('sequelize');
          declarations.push(`export declare const sequelize: import(${specifier}).Sequelize;`);
        }
        if (environment === 'objection' && module === 'knex') {
          bindings.push('knex');
          declarations.push(`export declare const knex: import(${specifier}).Knex;`);
        }
      }

      if (environment !== 'policy') bindings.push('User');
      if (environment === 'drizzle') {
        declarations.push(`export declare const User: import('../types/node_modules/drizzle-orm/sqlite-core/table.d.ts').SQLiteTable & {
          id: import('../types/node_modules/drizzle-orm/sqlite-core/columns/common.d.ts').SQLiteColumn;
          name: import('../types/node_modules/drizzle-orm/sqlite-core/columns/common.d.ts').SQLiteColumn;
          role: import('../types/node_modules/drizzle-orm/sqlite-core/columns/common.d.ts').SQLiteColumn;
          tenantId: import('../types/node_modules/drizzle-orm/sqlite-core/columns/common.d.ts').SQLiteColumn;
        };`);
      }
      if (environment === 'typeorm') {
        declarations.push("export declare const User: import('../types/node_modules/typeorm/index.d.ts').EntitySchema;");
      }
      if (environment === 'mikro') {
        declarations.push("export declare const User: import('../types/node_modules/@mikro-orm/sql-js/index.d.ts').EntitySchema;");
      }
      if (environment === 'sequelize') {
        declarations.push("export declare const User: import('../types/node_modules/sequelize/types/index.d.ts').ModelStatic<import('../types/node_modules/sequelize/types/index.d.ts').Model>;");
      }
      if (environment === 'objection') {
        declarations.push("export declare const User: typeof import('../types/node_modules/objection/typings/objection/index.d.ts').Model;");
      }

      return `export default ${JSON.stringify({ files, bindings, declarations: declarations.join('\n') })};`;
    },
  };
}

function exportedValues(path: string, options: ts.CompilerOptions) {
  const program = ts.createProgram([path], options);
  const checker = program.getTypeChecker();
  const module = checker.getSymbolAtLocation(program.getSourceFile(path)!);
  return checker.getExportsOfModule(module!).filter(symbol => {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    return symbol.name !== 'default' && (target.flags & ts.SymbolFlags.Value) !== 0 &&
      !symbol.declarations?.some(declaration =>
        ts.isExportSpecifier(declaration) && (declaration.isTypeOnly || declaration.parent.parent.isTypeOnly));
  }).map(symbol => symbol.name);
}
