(function () {
  const products = [
    { id: 'special', category: 'オードブル', name: 'Temiya特製オードブル', price: 6000, reserveDays: 4, cancelDays: 3, image: './assets/uploads/products/IMG_4483.JPG' },
    { id: 'oshi30', category: 'オードブル', name: '押し寿司オードブル30貫', price: 5000, reserveDays: 3, cancelDays: 2, image: './assets/uploads/products/IMG_4484.JPG' },
    { id: 'mix48', category: 'オードブル', name: '押し寿司&ロール寿司48貫', price: 7000, reserveDays: 3, cancelDays: 2, image: './assets/uploads/products/IMG_4757-web.jpg' },
    { id: 'aburi', category: '単品', name: '炙り押し寿司（8貫）', price: 1300, reserveDays: 2, cancelDays: 2, image: './assets/uploads/products/IMG_4753-web.jpg' },
    { id: 'california', category: '単品', name: '炙りカリフォルニアロール寿司（8貫）', price: 1300, reserveDays: 2, cancelDays: 2, image: './assets/uploads/products/IMG_4749-web.jpg' },
    { id: 'aburiMix', category: '単品', name: '炙り押し寿司&炙りカリフォルニアロール寿司（8貫）', price: 1400, reserveDays: 2, cancelDays: 2, image: 'placeholder-aburi-mix' },
    { id: 'spicy', category: '単品', name: 'スパイシーツナロール寿司（8貫）', price: 1200, reserveDays: 2, cancelDays: 2, image: './assets/uploads/products/IMG_4751-web.jpg' }
  ];

  window.TEMIYA_RESERVATION_CONFIG = Object.freeze({
    products: Object.freeze(products.map(product => Object.freeze(product))),
    pickupTimes: Object.freeze(['11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00']),
    dailyOrderLimit: 20
  });
})();
