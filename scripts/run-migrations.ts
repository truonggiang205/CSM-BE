import 'reflect-metadata';
import { createAllDataSources, AllDataSources } from './seeding/config';

type ServiceName = keyof AllDataSources;

async function main() {
  const arg = process.argv.find((a) => a.startsWith('--service='));
  const target = arg ? (arg.split('=')[1] as ServiceName) : undefined;
  const ds = createAllDataSources();
  const allEntries = Object.entries(ds) as Array<[ServiceName, AllDataSources[ServiceName]]>;
  const selected = target ? allEntries.filter(([name]) => name === target) : allEntries;

  if (selected.length === 0) {
    console.error(`❌ Service không hợp lệ: "${target}". Chọn một trong: ${Object.keys(ds).join(', ')}`);
    process.exit(1);
  }

  console.log(`🛠️  Đang chạy TypeORM migrations (${target || 'tất cả service'})...`);

  try {
    for (const [name, dataSource] of selected) {
      await dataSource.initialize();
      const ran = await dataSource.runMigrations();
      if (ran.length > 0) {
        console.log(`   ✅ [${name}] Đã chạy ${ran.length} migration:`);
        for (const m of ran) {
          console.log(`      - ${m.name}`);
        }
      } else {
        console.log(`   ✅ [${name}] Không có migration mới cần chạy.`);
      }
      await dataSource.destroy();
    }
    console.log('\n✅ Hoàn tất chạy migrations.');
  } catch (err) {
    console.error('\n❌ Lỗi khi chạy migration:', err);
    process.exitCode = 1;
    for (const [, dataSource] of selected) {
      if (dataSource.isInitialized) {
        await dataSource.destroy();
      }
    }
  }
}

main();
