import { createProtonAlias } from './features/generate-email-alias/lambda/index';

(async () => {
  console.log('Starting local Proton Pass test...');
  console.log('Browser will open in visible mode (headless: false)');

  try {
    const alias = await createProtonAlias();
    console.log('\n✅ SUCCESS! Created alias:', alias);
    process.exit(0);
  } catch (error) {
    console.error('\n❌ FAILED:', error);
    process.exit(1);
  }
})();
