const fs = require('fs');
const path = require('path');

function processFile(filePath) {
  let content = fs.readFileSync(filePath, 'utf8');

  // Replace const { x } = require('y') with import { x } from 'y'
  content = content.replace(/const\s+\{([^}]+)\}\s*=\s*require\((['"`][^'"`]+['"`])\);?/g, 'import { $1 } from $2;');
  
  // Replace const x = require('y') with import x from 'y'
  content = content.replace(/const\s+([A-Za-z0-9_]+)\s*=\s*require\((['"`][^'"`]+['"`])\);?/g, 'import $1 from $2;');
  
  // Replace module.exports = { x, y } with export { x, y }
  content = content.replace(/module\.exports\s*=\s*\{([^}]+)\};?/g, 'export { $1 };');
  
  // Replace module.exports = x with export default x
  content = content.replace(/module\.exports\s*=\s*([A-Za-z0-9_]+);?/g, 'export default $1;');

  // Replace __dirname with import.meta.dirname
  content = content.replace(/__dirname/g, 'import.meta.dirname');

  // Replace let x = require('y') (edge cases)
  content = content.replace(/let\s+([A-Za-z0-9_]+)\s*=\s*require\((['"`][^'"`]+['"`])\);?/g, 'import $1 from $2;');

  // Replace require('dotenv').config(...) with import dotenv from 'dotenv'; dotenv.config(...)
  content = content.replace(/require\('dotenv'\)\.config\(([^)]*)\);?/g, "import dotenv from 'dotenv';\ndotenv.config($1);");

  // Fix up .js extensions for local imports (ES modules require .js extensions)
  content = content.replace(/from\s+['"](\.[^'"]+)['"]/g, (match, p1) => {
    if (!p1.endsWith('.js') && !p1.endsWith('.json')) {
      return `from '${p1}.js'`;
    }
    return match;
  });
  
  content = content.replace(/import\s+([A-Za-z0-9_]+)\s+from\s+['"](\.[^'"]+)['"]/g, (match, p1, p2) => {
    if (!p2.endsWith('.js') && !p2.endsWith('.json')) {
      return `import ${p1} from '${p2}.js'`;
    }
    return match;
  });

  content = content.replace(/import\s+\{([^}]+)\}\s+from\s+['"](\.[^'"]+)['"]/g, (match, p1, p2) => {
    if (!p2.endsWith('.js') && !p2.endsWith('.json')) {
      return `import {${p1}} from '${p2}.js'`;
    }
    return match;
  });

  fs.writeFileSync(filePath, content, 'utf8');
  console.log(`Converted ${filePath}`);
}

function walkDir(dir) {
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const fullPath = path.join(dir, file);
    if (fs.statSync(fullPath).isDirectory()) {
      if (file !== 'node_modules') walkDir(fullPath);
    } else if (fullPath.endsWith('.js')) {
      processFile(fullPath);
    }
  }
}

walkDir(path.join(__dirname, 'server'));
processFile(path.join(__dirname, 'api', 'index.js'));
