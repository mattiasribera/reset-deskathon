import { Jimp } from 'jimp';
import fs from 'node:fs';
import path from 'node:path';

const DEMO_DIR = path.join('reset', 'recursos-demo');
const files = ['demo-perfume-1.jpg', 'demo-perfume-2.jpg', 'demo-perfume-3.jpg'];

async function compressImage(filename) {
  const inputPath = path.join(DEMO_DIR, filename);
  const outputPath = path.join(DEMO_DIR, filename);
  
  const image = await Jimp.read(inputPath);
  console.log(`${filename}: ${image.width}x${image.height}, ${(fs.statSync(inputPath).size / 1024).toFixed(1)} KB`);
  
  // Resize if height > 1080px, maintaining aspect ratio
  if (image.height > 1080) {
    image.resize({ w: Jimp.AUTO, h: 1080 });
    console.log(`  Resized to: ${image.width}x${image.height}`);
  }
  
  // Find quality that gets us under 950 KB
  let quality = 85;
  let buffer;
  let sizeKB;
  
  do {
    buffer = await image.getBuffer('image/jpeg', { quality });
    sizeKB = buffer.length / 1024;
    if (sizeKB > 950) {
      quality -= 5;
    }
  } while (sizeKB > 950 && quality > 10);
  
  if (sizeKB > 950) {
    // If still too large, resize further
    let scale = 0.9;
    while (sizeKB > 950 && scale > 0.3) {
      image.scale(scale);
      buffer = await image.getBuffer('image/jpeg', { quality });
      sizeKB = buffer.length / 1024;
      scale -= 0.1;
    }
  }
  
  fs.writeFileSync(outputPath, buffer);
  console.log(`  Final: ${(buffer.length / 1024).toFixed(1)} KB (quality: ${quality})`);
  console.log(`  Final dimensions: ${image.width}x${image.height}`);
  console.log('');
  
  return { filename, sizeKB: buffer.length / 1024, width: image.width, height: image.height };
}

async function main() {
  console.log('Compressing demo images...\n');
  const results = [];
  for (const file of files) {
    const result = await compressImage(file);
    results.push(result);
  }
  
  console.log('Summary:');
  results.forEach(r => {
    console.log(`${r.filename}: ${r.sizeKB.toFixed(1)} KB, ${r.width}x${r.height}`);
  });
  
  const allUnder = results.every(r => r.sizeKB < 950);
  console.log(`\nAll under 950 KB: ${allUnder ? 'YES' : 'NO'}`);
  
  process.exit(allUnder ? 0 : 1);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});