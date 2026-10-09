export const PIN_RULE_MESSAGE =
  'PIN harus 4-8 digit angka dan tidak boleh mudah ditebak (mis. 1234, 1111, 8888)';

const ASC = '0123456789';
const DESC = '9876543210';

export function isValidPin(pin) {
  if (typeof pin !== 'string' || !/^\d{4,8}$/.test(pin)) return false;
  if (/^(\d)\1+$/.test(pin)) return false; // 0000, 8888, ...
  if (ASC.includes(pin) || DESC.includes(pin)) return false; // 1234, 4321, ...
  return true;
}
