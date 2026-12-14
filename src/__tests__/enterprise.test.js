import test from 'node:test';
import assert from 'node:assert/strict';
import { InventoryController } from '../controllers/InventoryController.js';
import { ConsumiblesController } from '../controllers/ConsumiblesController.js';
import { ConsumiblesRepository } from '../services/ConsumiblesRepository.js';
import { AuthService, DEFAULT_PERMISSIONS_BY_ROLE, hashPassword } from '../services/AuthService.js';
import { parseVoiceCommand, naturalCompare } from '../utils/voiceAssistant.js';

test('Aislamiento: los checklists de recepción NO se agregan al Archivo Maestro automáticamente', () => {
  const batches = [
    {
      id: 'master-1',
      name: 'Inventario Maestro',
      folio: 'MAESTRO',
      isMaster: true,
      expectedSeries: [
        { serial: 'U65160F6H000001', material: 'MFCT4500DW', status: 'DISPONIBLE' }
      ]
    },
    {
      id: 'rec-2',
      name: '[FOLIO #45] Lote Recepción',
      folio: 'FOLIO #45',
      isMaster: false,
      expectedSeries: [
        { serial: 'U65160F6H999999', material: 'MFCL5915DW', status: 'DISPONIBLE', isScanned: true }
      ]
    }
  ];

  const masterPrinters = InventoryController.extractAllPrinters(batches);
  assert.equal(masterPrinters.length, 1);
  assert.equal(masterPrinters[0].serial, 'U65160F6H000001');
});

test('Códigos de barras UPC: genera variantes de 11 y 12 dígitos con cero inicial', () => {
  const variants11 = ConsumiblesRepository.getBarcodeVariants('12502642787');
  assert.ok(variants11.includes('12502642787'));
  assert.ok(variants11.includes('012502642787'));

  const variants12 = ConsumiblesRepository.getBarcodeVariants('012502642787');
  assert.ok(variants12.includes('012502642787'));
  assert.ok(variants12.includes('12502642787'));
});

test('Cruce Impresora ↔ Consumibles compatibles detecta tóners/tambores y excluye la propia impresora', () => {
  const mockCatalog = [
    { id: 1, clave: 'MFCL5915DW', nombre: 'Multifuncional Brother MFCL5915DW', categoria: 'MFP', existencias: 5 },
    { id: 2, clave: 'TN920XXL', nombre: 'Cartucho Toner Brother TN920XXL para DCPL5660DN, MFCL5915DW', categoria: 'Toner', existencias: 51 },
    { id: 3, clave: 'C-DR920', nombre: 'Unidad de Imagen Drum DR920 para MFCL5915DW', categoria: 'Tambor', existencias: 19 }
  ];

  const compat = ConsumiblesController.findCompatibleForPrinter('MFCL5915DW', mockCatalog);
  assert.equal(compat.length, 2);
  assert.equal(compat.some((c) => c.clave === 'MFCL5915DW'), false);
  assert.ok(compat.some((c) => c.clave === 'TN920XXL'));
  assert.ok(compat.some((c) => c.clave === 'C-DR920'));
});

test('Seguridad y Permisos: contraseña Cdm2003@ y separación de roles Gerente vs Operador', async () => {
  const h1 = await hashPassword('Cdm2003@');
  const h2 = await hashPassword('Cdm2003@');
  const hWrong = await hashPassword('otro123');
  assert.equal(h1, h2);
  assert.notEqual(h1, hWrong);

  const gerente = { role: 'GERENTE', permissions: DEFAULT_PERMISSIONS_BY_ROLE.GERENTE };
  const operador = { role: 'OPERADOR', permissions: DEFAULT_PERMISSIONS_BY_ROLE.OPERADOR };

  assert.equal(AuthService.hasPermission(gerente, 'canUploadMaster'), true);
  assert.equal(AuthService.hasPermission(gerente, 'canManageUsers'), true);
  assert.equal(AuthService.hasPermission(gerente, 'canDeleteRecords'), true);

  assert.equal(AuthService.hasPermission(operador, 'canUseMobileMode'), true);
  assert.equal(AuthService.hasPermission(operador, 'canUseOfficeMode'), false);
  assert.equal(AuthService.hasPermission(operador, 'canUploadMaster'), false);
  assert.equal(AuthService.hasPermission(operador, 'canDeleteRecords'), false);
  assert.equal(AuthService.hasPermission(operador, 'canManageUsers'), false);
});

test('Utilidad de ordenamiento natural: Pasillo 2 antes que Pasillo 10', () => {
  const rows = ['Pasillo 10', 'Pasillo 2', 'Pasillo 1', 'Pasillo 11'];
  rows.sort(naturalCompare);
  assert.deepEqual(rows, ['Pasillo 1', 'Pasillo 2', 'Pasillo 10', 'Pasillo 11']);
  assert.equal(parseVoiceCommand('sí correcto'), 'YES');
  assert.equal(parseVoiceCommand('no cambiar'), 'NO');
});
