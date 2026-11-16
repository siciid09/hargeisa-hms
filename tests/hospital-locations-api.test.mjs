import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = (file) => readFile(new URL(file, import.meta.url), 'utf8');

test('ward, room and bed endpoints enforce their dedicated read/create permissions and authenticated organization scope', async () => {
  const [wardController, roomController, bedController] = await Promise.all([
    source('../src/modules/wards/ward.controller.ts'),
    source('../src/modules/rooms/room.controller.ts'),
    source('../src/modules/beds/bed.controller.ts'),
  ]);

  assert.match(wardController, /requirePermission\([\s\S]*?WARD_PERMISSIONS\.CREATE[\s\S]*?\)/);
  assert.match(wardController, /requirePermission\([\s\S]*?WARD_PERMISSIONS\.READ[\s\S]*?\)/);
  assert.match(wardController, /createWardService\(\s*auth\.organizationId\s*,\s*body\s*\)/);
  assert.match(wardController, /searchWardsService\(\s*auth\.organizationId\s*,\s*searchParams\s*\)/);

  assert.match(roomController, /requirePermission\([\s\S]*?ROOM_PERMISSIONS\.CREATE[\s\S]*?\)/);
  assert.match(roomController, /requirePermission\([\s\S]*?ROOM_PERMISSIONS\.READ[\s\S]*?\)/);
  assert.match(roomController, /createRoomService\(\s*auth\.organizationId\s*,\s*body\s*\)/);
  assert.match(roomController, /searchRoomsService\(\s*auth\.organizationId\s*,\s*searchParams\s*,\s*routeWardId\s*\)/);

  assert.match(bedController, /requirePermission\([\s\S]*?BED_PERMISSIONS\.CREATE[\s\S]*?\)/);
  assert.match(bedController, /requirePermission\([\s\S]*?BED_PERMISSIONS\.READ[\s\S]*?\)/);
  assert.match(bedController, /createBedService\(\s*auth\.organizationId\s*,\s*body\s*\)/);
  assert.match(bedController, /searchBedsService\(\s*auth\.organizationId\s*,\s*searchParams\s*,\s*routeRoomId\s*\)/);
});

test('services validate facility → ward → room → bed organization relationships and keep availability filters intact', async () => {
  const [wardService, roomService, bedService, bedRepository] = await Promise.all([
    source('../src/modules/wards/ward.service.ts'),
    source('../src/modules/rooms/room.service.ts'),
    source('../src/modules/beds/bed.service.ts'),
    source('../src/modules/beds/bed.repository.ts'),
  ]);

  assert.match(wardService, /facilityBelongsToOrganization\(\s*data\.facilityId\s*,\s*organizationId\s*\)/);
  assert.match(roomService, /wardBelongsToOrganization\(\s*data\.wardId\s*,\s*organizationId\s*\)/);
  assert.match(bedService, /wardBelongsToOrganization\(\s*data\.wardId\s*,\s*organizationId\s*\)/);
  assert.match(bedService, /roomBelongsToWard\(\s*data\.roomId\s*,\s*data\.wardId\s*,\s*organizationId\s*\)/);
  assert.match(bedRepository, /WHERE f\.organization_id = \$1/);
  assert.match(bedRepository, /AND b\.active = TRUE[\s\S]*?AND b\.operational_status = 'available'[\s\S]*?NOT EXISTS/);
  assert.match(bedRepository, /occupied\.status = 'active'[\s\S]*?occupied\.ends_at IS NULL/);
});

test('location creation schemas require the parent and default new records to active', async () => {
  const [wardSchema, roomSchema, bedSchema] = await Promise.all([
    source('../src/modules/wards/ward.validation.ts'),
    source('../src/modules/rooms/room.validation.ts'),
    source('../src/modules/beds/bed.validation.ts'),
  ]);
  assert.match(wardSchema, /createWardSchema[\s\S]*?facilityId:[\s\S]*?uuidSchema/);
  assert.match(wardSchema, /active:[\s\S]*?default\(true\)/);
  assert.match(roomSchema, /createRoomSchema[\s\S]*?wardId:[\s\S]*?uuidSchema/);
  assert.match(roomSchema, /active:[\s\S]*?default\(true\)/);
  assert.match(bedSchema, /createBedSchema[\s\S]*?wardId:[\s\S]*?uuidSchema/);
  assert.match(bedSchema, /roomId:[\s\S]*?uuidSchema/);
  assert.match(bedSchema, /operationalStatus:[\s\S]*?default\('available'\)/);
  assert.match(bedSchema, /active:[\s\S]*?default\(true\)/);
});
