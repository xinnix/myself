import { PrismaClient, Prisma } from '@myself/database';

/**
 * 服装线零售演示数据（M1–M5）：
 * 7 家门店 + 总仓、员工与邀请码、女装多色多码商品/SKU、采购单与分批入库、
 * 期初导入、调拨（草稿/拣货/在途/已收货/结案）、门店扫码开单与业绩、
 * 顾客/试穿反馈/回访任务/缺货登记/复购任务/看板底数。
 *
 * 全部使用固定 ID upsert，可重复执行；库存余额只通过「新流水」推进，
 * 重复执行不会重复加减（见 applySeedMovement）。
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(now: Date, days: number, extraMinutes = 0): Date {
  return new Date(now.getTime() - days * DAY_MS - extraMinutes * 60 * 1000);
}

function fen(yuan: number): number {
  return Math.round(yuan * 100);
}

// ============================================
// 静态数据定义
// ============================================

const STORES = [
  {
    id: 'seed-store-01',
    name: 'MYSELF·滨江店',
    code: 'S001',
    address: '杭州市滨江区江南大道 228 号',
    phone: '0571-88001001',
    sort: 1,
  },
  {
    id: 'seed-store-02',
    name: 'MYSELF·湖滨银泰店',
    code: 'S002',
    address: '杭州市上城区延安路 98 号湖滨银泰 in77 B 区',
    phone: '0571-88001002',
    sort: 2,
  },
  {
    id: 'seed-store-03',
    name: 'MYSELF·城西银泰店',
    code: 'S003',
    address: '杭州市拱墅区丰潭路 380 号城西银泰城',
    phone: '0571-88001003',
    sort: 3,
  },
  {
    id: 'seed-store-04',
    name: 'MYSELF·万象城店',
    code: 'S004',
    address: '杭州市上城区富春路 701 号万象城',
    phone: '0571-88001004',
    sort: 4,
  },
  {
    id: 'seed-store-05',
    name: 'MYSELF·来福士店',
    code: 'S005',
    address: '杭州市上城区新业路 228 号来福士中心',
    phone: '0571-88001005',
    sort: 5,
  },
  {
    id: 'seed-store-06',
    name: 'MYSELF·龙湖天街店',
    code: 'S006',
    address: '杭州市钱塘区金沙大道 560 号龙湖天街',
    phone: '0571-88001006',
    sort: 6,
  },
  {
    id: 'seed-store-07',
    name: 'MYSELF·远洋乐堤港店',
    code: 'S007',
    address: '杭州市拱墅区丽水路 58 号远洋乐堤港',
    phone: '0571-88001007',
    sort: 7,
  },
] as const;

type EmployeeDef = {
  id: string;
  name: string;
  title: string;
  bio: string;
  skills: string;
  storeCode: string; // 门店 code，CENTRAL 为总仓
  sort: number;
  devOpenid?: string; // 已绑定员工端的本地 devOpenid（登录时输入去前缀部分）
  inviteCode?: string; // 未绑定员工的有效邀请码
};

const EMPLOYEES: EmployeeDef[] = [
  {
    id: 'seed-emp-00',
    name: '王建国',
    title: '总仓仓储主管',
    bio: '十年服装仓储经验，负责验货入库与门店调拨发货。',
    skills: '验货,入库,调拨,拣货',
    storeCode: 'CENTRAL',
    sort: 0,
    devOpenid: 'warehouse',
  },
  {
    id: 'seed-emp-01',
    name: '林晓',
    title: '资深店长',
    bio: '滨江店店长，擅长通勤女装搭配与顾客长期经营。',
    skills: '搭配,复购,客诉处理',
    storeCode: 'S001',
    sort: 1,
    devOpenid: 'linxiao',
  },
  {
    id: 'seed-emp-02',
    name: '周雨桐',
    title: '导购顾问',
    bio: '滨江店导购，擅长试穿服务与新品推荐。',
    skills: '试穿服务,新品推荐',
    storeCode: 'S001',
    sort: 2,
    inviteCode: 'MYSELF02',
  },
  {
    id: 'seed-emp-03',
    name: '陈思远',
    title: '店长',
    bio: '湖滨银泰店店长，资深买手型店长。',
    skills: '买手选款,门店运营',
    storeCode: 'S002',
    sort: 3,
    inviteCode: 'MYSELF03',
  },
  {
    id: 'seed-emp-04',
    name: '苏婉婷',
    title: '资深搭配师',
    bio: '湖滨银泰店搭配师，擅长大衣与针织品类。',
    skills: '搭配,针织,大衣',
    storeCode: 'S002',
    sort: 4,
    inviteCode: 'MYSELF04',
  },
  {
    id: 'seed-emp-05',
    name: '赵一鸣',
    title: '店长',
    bio: '城西银泰店店长。',
    skills: '门店运营,陈列',
    storeCode: 'S003',
    sort: 5,
    inviteCode: 'MYSELF05',
  },
  {
    id: 'seed-emp-06',
    name: '何佳宁',
    title: '导购顾问',
    bio: '万象城店导购。',
    skills: '试穿服务,会员维护',
    storeCode: 'S004',
    sort: 6,
    inviteCode: 'MYSELF06',
  },
  {
    id: 'seed-emp-07',
    name: '孙可欣',
    title: '店长',
    bio: '来福士店店长。',
    skills: '门店运营,大单成交',
    storeCode: 'S005',
    sort: 7,
    inviteCode: 'MYSELF07',
  },
  {
    id: 'seed-emp-08',
    name: '李沐阳',
    title: '导购顾问',
    bio: '龙湖天街店导购。',
    skills: '试穿服务,校园客群',
    storeCode: 'S006',
    sort: 8,
    inviteCode: 'MYSELF08',
  },
  {
    id: 'seed-emp-09',
    name: '吴静怡',
    title: '店长',
    bio: '远洋乐堤港店店长。',
    skills: '门店运营,新店筹备',
    storeCode: 'S007',
    sort: 9,
    inviteCode: 'MYSELF09',
  },
  {
    id: 'seed-emp-10',
    name: '郑浩',
    title: '导购顾问',
    bio: '城西银泰店导购。',
    skills: '试穿服务',
    storeCode: 'S003',
    sort: 10,
    inviteCode: 'MYSELF10',
  },
];

type ProductDef = {
  id: string;
  styleNo: string;
  slug: string;
  name: string;
  category: string;
  season: string;
  description: string;
  costFen: number;
  priceFen: number;
  status: 'DRAFT' | 'ACTIVE';
  priced: boolean;
  colors: { name: string; sizes: string[] }[];
};

const PRODUCTS: ProductDef[] = [
  {
    id: 'seed-prod-01',
    styleNo: 'MS26AW001',
    slug: 'style-ms26aw001',
    name: '法式收腰羊毛混纺连衣裙',
    category: '连衣裙',
    season: '2026秋冬',
    description: '收腰伞摆版型，羊毛混纺面料挺括保暖，通勤约会皆宜。',
    costFen: fen(268),
    priceFen: fen(699),
    status: 'ACTIVE',
    priced: true,
    colors: [
      { name: '焦糖棕', sizes: ['S', 'M', 'L'] },
      { name: '奶油杏', sizes: ['S', 'M', 'L'] },
    ],
  },
  {
    id: 'seed-prod-02',
    styleNo: 'MS26AW002',
    slug: 'style-ms26aw002',
    name: '双面呢中长款大衣',
    category: '外套',
    season: '2026秋冬',
    description: '双面呢手工缝制，落肩廓形显高显瘦，秋冬衣橱必备。',
    costFen: fen(425),
    priceFen: fen(1099),
    status: 'ACTIVE',
    priced: true,
    colors: [
      { name: '燕麦白', sizes: ['S', 'M', 'L', 'XL'] },
      { name: '藏青', sizes: ['S', 'M', 'L', 'XL'] },
    ],
  },
  {
    id: 'seed-prod-03',
    styleNo: 'MS26AW003',
    slug: 'style-ms26aw003',
    name: '软糯羊绒混纺针织衫',
    category: '针织衫',
    season: '2026秋冬',
    description: '羊绒混纺纱线，亲肤软糯不扎，基础圆领百搭内搭。',
    costFen: fen(135),
    priceFen: fen(359),
    status: 'ACTIVE',
    priced: true,
    colors: [
      { name: '雾霾蓝', sizes: ['M', 'L', 'XL'] },
      { name: '酒红', sizes: ['M', 'L', 'XL'] },
    ],
  },
  {
    id: 'seed-prod-04',
    styleNo: 'MS26AW004',
    slug: 'style-ms26aw004',
    name: '高腰垂感西装阔腿裤',
    category: '裤装',
    season: '2026秋冬',
    description: '高腰直筒阔腿剪裁，垂感西装面料，显腿长不挑身材。',
    costFen: fen(118),
    priceFen: fen(329),
    status: 'ACTIVE',
    priced: true,
    colors: [
      { name: '黑色', sizes: ['S', 'M', 'L'] },
      { name: '焦糖棕', sizes: ['S', 'M', 'L'] },
    ],
  },
  {
    id: 'seed-prod-05',
    styleNo: 'MS26SS005',
    slug: 'style-ms26ss005',
    name: '重磅真丝缎面衬衫',
    category: '衬衫',
    season: '2026春夏',
    description: '19 姆米重磅真丝，缎面光泽柔和，通勤内搭外穿皆可。',
    costFen: fen(156),
    priceFen: fen(429),
    status: 'ACTIVE',
    priced: true,
    colors: [
      { name: '奶油杏', sizes: ['S', 'M', 'L'] },
      { name: '墨绿', sizes: ['S', 'M', 'L'] },
    ],
  },
  {
    id: 'seed-prod-06',
    styleNo: 'MS26AW006',
    slug: 'style-ms26aw006',
    name: '复古格纹半身长裙',
    category: '半裙',
    season: '2026秋冬',
    description: '复古格纹毛呢长裙，高腰 A 字版型，秋冬氛围感单品。',
    costFen: fen(128),
    priceFen: fen(359),
    status: 'ACTIVE',
    priced: true,
    colors: [
      { name: '焦糖棕', sizes: ['S', 'M', 'L'] },
      { name: '灰咖', sizes: ['S', 'M', 'L'] },
    ],
  },
  {
    id: 'seed-prod-07',
    styleNo: 'MS26AW007',
    slug: 'style-ms26aw007',
    name: '慵懒风落肩针织开衫',
    category: '针织衫',
    season: '2026秋冬',
    description: '宽松落肩版型，刚入库待定价。',
    costFen: fen(142),
    priceFen: 0,
    status: 'DRAFT',
    priced: false,
    colors: [
      { name: '燕麦白', sizes: ['S', 'M', 'L'] },
      { name: '雾霾蓝', sizes: ['S', 'M', 'L'] },
    ],
  },
  {
    id: 'seed-prod-08',
    styleNo: 'MS26AW008',
    slug: 'style-ms26aw008',
    name: '新中式提花马甲',
    category: '马甲',
    season: '2026秋冬',
    description: '新中式提花马甲，叠穿西装或衬衫都出彩，已定价待上架。',
    costFen: fen(158),
    priceFen: fen(459),
    status: 'DRAFT',
    priced: true,
    colors: [
      { name: '酒红', sizes: ['S', 'M', 'L'] },
      { name: '墨绿', sizes: ['S', 'M', 'L'] },
    ],
  },
];

type PoLineDef = { styleNo: string; color: string; items: { size: string; qty: number }[] };
type PoDef = {
  id: string;
  orderNo: string;
  status: 'DRAFT' | 'SUBMITTED' | 'PARTIAL' | 'RECEIVED' | 'CLOSED' | 'CANCELLED';
  supplierName: string;
  remark: string;
  submittedDaysAgo?: number;
  receivedDaysAgo?: number;
  lines: PoLineDef[];
  receipt?: {
    id: string;
    receiptNo: string;
    daysAgo: number;
    remark: string;
    // 按 lineIndex → size 指定实收/瑕疵；未列出的行/码视为未入库
    received: Record<number, Record<string, { qty: number; defective?: number; reason?: string }>>;
  };
};

const PURCHASE_ORDERS: PoDef[] = [
  {
    id: 'seed-po-1',
    orderNo: 'PO-SEED-0001',
    status: 'RECEIVED',
    supplierName: '杭州四季青·锦尚服饰',
    remark: '2026 秋冬首单（连衣裙 / 大衣 / 阔腿裤）',
    submittedDaysAgo: 140,
    receivedDaysAgo: 138,
    lines: [
      {
        styleNo: 'MS26AW001',
        color: '焦糖棕',
        items: [
          { size: 'S', qty: 12 },
          { size: 'M', qty: 16 },
          { size: 'L', qty: 10 },
        ],
      },
      {
        styleNo: 'MS26AW001',
        color: '奶油杏',
        items: [
          { size: 'S', qty: 8 },
          { size: 'M', qty: 10 },
          { size: 'L', qty: 8 },
        ],
      },
      {
        styleNo: 'MS26AW002',
        color: '燕麦白',
        items: [
          { size: 'S', qty: 6 },
          { size: 'M', qty: 8 },
          { size: 'L', qty: 8 },
          { size: 'XL', qty: 4 },
        ],
      },
      {
        styleNo: 'MS26AW002',
        color: '藏青',
        items: [
          { size: 'S', qty: 5 },
          { size: 'M', qty: 6 },
          { size: 'L', qty: 6 },
          { size: 'XL', qty: 3 },
        ],
      },
      {
        styleNo: 'MS26AW004',
        color: '黑色',
        items: [
          { size: 'S', qty: 8 },
          { size: 'M', qty: 10 },
          { size: 'L', qty: 8 },
        ],
      },
      {
        styleNo: 'MS26AW004',
        color: '焦糖棕',
        items: [
          { size: 'S', qty: 6 },
          { size: 'M', qty: 8 },
          { size: 'L', qty: 6 },
        ],
      },
    ],
    receipt: {
      id: 'seed-pr-1',
      receiptNo: 'PR-SEED-0001',
      daysAgo: 138,
      remark: '全部验收入库',
      received: {
        0: {
          S: { qty: 12 },
          M: { qty: 16 },
          L: { qty: 10 },
        },
        1: {
          S: { qty: 8 },
          M: { qty: 10 },
          L: { qty: 8 },
        },
        2: {
          S: { qty: 6 },
          M: { qty: 8 },
          L: { qty: 8 },
          XL: { qty: 4 },
        },
        3: {
          S: { qty: 5 },
          M: { qty: 6 },
          L: { qty: 6 },
          XL: { qty: 3 },
        },
        4: {
          S: { qty: 8 },
          M: { qty: 10 },
          L: { qty: 8 },
        },
        5: {
          S: { qty: 6 },
          M: { qty: 8 },
          L: { qty: 6 },
        },
      },
    },
  },
  {
    id: 'seed-po-2',
    orderNo: 'PO-SEED-0002',
    status: 'RECEIVED',
    supplierName: '广州十三行·初见制衣',
    remark: '2026 秋冬第二单（针织 / 真丝衬衫 / 半裙）',
    submittedDaysAgo: 136,
    receivedDaysAgo: 134,
    lines: [
      {
        styleNo: 'MS26AW003',
        color: '雾霾蓝',
        items: [
          { size: 'M', qty: 10 },
          { size: 'L', qty: 12 },
          { size: 'XL', qty: 8 },
        ],
      },
      {
        styleNo: 'MS26AW003',
        color: '酒红',
        items: [
          { size: 'M', qty: 6 },
          { size: 'L', qty: 8 },
          { size: 'XL', qty: 6 },
        ],
      },
      {
        styleNo: 'MS26SS005',
        color: '奶油杏',
        items: [
          { size: 'S', qty: 6 },
          { size: 'M', qty: 6 },
          { size: 'L', qty: 6 },
        ],
      },
      {
        styleNo: 'MS26SS005',
        color: '墨绿',
        items: [
          { size: 'S', qty: 4 },
          { size: 'M', qty: 5 },
          { size: 'L', qty: 4 },
        ],
      },
      {
        styleNo: 'MS26AW006',
        color: '焦糖棕',
        items: [
          { size: 'S', qty: 5 },
          { size: 'M', qty: 6 },
          { size: 'L', qty: 5 },
        ],
      },
      {
        styleNo: 'MS26AW006',
        color: '灰咖',
        items: [
          { size: 'S', qty: 5 },
          { size: 'M', qty: 5 },
          { size: 'L', qty: 5 },
        ],
      },
    ],
    receipt: {
      id: 'seed-pr-2',
      receiptNo: 'PR-SEED-0002',
      daysAgo: 134,
      remark: '全部验收入库',
      received: {
        0: {
          M: { qty: 10 },
          L: { qty: 12 },
          XL: { qty: 8 },
        },
        1: {
          M: { qty: 6 },
          L: { qty: 8 },
          XL: { qty: 6 },
        },
        2: {
          S: { qty: 6 },
          M: { qty: 6 },
          L: { qty: 6 },
        },
        3: {
          S: { qty: 4 },
          M: { qty: 5 },
          L: { qty: 4 },
        },
        4: {
          S: { qty: 5 },
          M: { qty: 6 },
          L: { qty: 5 },
        },
        5: {
          S: { qty: 5 },
          M: { qty: 5 },
          L: { qty: 5 },
        },
      },
    },
  },
  {
    id: 'seed-po-3',
    orderNo: 'PO-SEED-0003',
    status: 'PARTIAL',
    supplierName: '苏州盛泽·云锦纺织',
    remark: '开衫首单，分批到货中（1 件抽丝瑕疵）',
    submittedDaysAgo: 25,
    receivedDaysAgo: 8,
    lines: [
      {
        styleNo: 'MS26AW007',
        color: '燕麦白',
        items: [
          { size: 'S', qty: 8 },
          { size: 'M', qty: 10 },
          { size: 'L', qty: 8 },
        ],
      },
      {
        styleNo: 'MS26AW007',
        color: '雾霾蓝',
        items: [
          { size: 'S', qty: 8 },
          { size: 'M', qty: 8 },
          { size: 'L', qty: 10 },
        ],
      },
    ],
    receipt: {
      id: 'seed-pr-3',
      receiptNo: 'PR-SEED-0003',
      daysAgo: 8,
      remark: '首批到货，部分瑕疵未入库',
      received: {
        0: {
          S: { qty: 4, defective: 1, reason: '面料抽丝' },
          M: { qty: 6 },
          L: { qty: 8 },
        },
        1: {
          M: { qty: 4 },
        },
      },
    },
  },
  {
    id: 'seed-po-4',
    orderNo: 'PO-SEED-0004',
    status: 'RECEIVED',
    supplierName: '苏州盛泽·云锦纺织',
    remark: '新中式马甲，已定价待上架',
    submittedDaysAgo: 30,
    receivedDaysAgo: 20,
    lines: [
      {
        styleNo: 'MS26AW008',
        color: '酒红',
        items: [
          { size: 'S', qty: 5 },
          { size: 'M', qty: 6 },
          { size: 'L', qty: 5 },
        ],
      },
      {
        styleNo: 'MS26AW008',
        color: '墨绿',
        items: [
          { size: 'S', qty: 4 },
          { size: 'M', qty: 4 },
          { size: 'L', qty: 4 },
        ],
      },
    ],
    receipt: {
      id: 'seed-pr-4',
      receiptNo: 'PR-SEED-0004',
      daysAgo: 20,
      remark: '全部验收入库',
      received: {
        0: {
          S: { qty: 5 },
          M: { qty: 6 },
          L: { qty: 5 },
        },
        1: {
          S: { qty: 4 },
          M: { qty: 4 },
          L: { qty: 4 },
        },
      },
    },
  },
  {
    id: 'seed-po-5',
    orderNo: 'PO-SEED-0005',
    status: 'SUBMITTED',
    supplierName: '杭州四季青·锦尚服饰',
    remark: '爆款补货单（待收货）',
    submittedDaysAgo: 4,
    lines: [
      {
        styleNo: 'MS26AW001',
        color: '焦糖棕',
        items: [
          { size: 'S', qty: 8 },
          { size: 'M', qty: 10 },
          { size: 'L', qty: 8 },
        ],
      },
      {
        styleNo: 'MS26AW002',
        color: '燕麦白',
        items: [
          { size: 'S', qty: 4 },
          { size: 'M', qty: 5 },
          { size: 'L', qty: 5 },
          { size: 'XL', qty: 2 },
        ],
      },
    ],
  },
  {
    id: 'seed-po-6',
    orderNo: 'PO-SEED-0006',
    status: 'DRAFT',
    supplierName: '广州十三行·初见制衣',
    remark: '草稿采购单：高领打底衫（尚未提交建款）',
    lines: [
      {
        styleNo: 'MS26AW009',
        color: '黑色',
        items: [
          { size: 'S', qty: 10 },
          { size: 'M', qty: 12 },
          { size: 'L', qty: 10 },
        ],
      },
      {
        styleNo: 'MS26AW009',
        color: '燕麦白',
        items: [
          { size: 'S', qty: 6 },
          { size: 'M', qty: 8 },
          { size: 'L', qty: 6 },
        ],
      },
    ],
  },
];

// 草稿采购单新款的成本（不在 PRODUCTS 中，仅用于草稿明细）
const DRAFT_NEW_STYLE_COST: Record<string, { name: string; costFen: number }> = {
  MS26AW009: { name: '高领修身打底衫', costFen: fen(89) },
};

type TransferItemDef = {
  styleNo: string;
  color: string;
  size: string;
  plannedQty: number;
  pickedQty: number;
  shippedQty: number;
  receivedQty: number;
  differenceReason?: string;
};

type TransferDef = {
  id: string;
  transferNo: string;
  toStoreCode: string;
  status: 'DRAFT' | 'PICKING' | 'SHIPPED' | 'RECEIVED' | 'CLOSED' | 'CANCELLED';
  remark: string;
  createdDaysAgo: number;
  shippedDaysAgo?: number;
  receivedDaysAgo?: number;
  closedDaysAgo?: number;
  items: TransferItemDef[];
};

const TRANSFERS: TransferDef[] = [
  {
    id: 'seed-transfer-1',
    transferNo: 'TR-SEED-0001',
    toStoreCode: 'S001',
    status: 'CLOSED',
    remark: '滨江店开业首铺',
    createdDaysAgo: 126,
    shippedDaysAgo: 125,
    receivedDaysAgo: 124,
    closedDaysAgo: 123,
    items: [
      {
        styleNo: 'MS26AW001',
        color: '焦糖棕',
        size: 'M',
        plannedQty: 6,
        pickedQty: 6,
        shippedQty: 6,
        receivedQty: 6,
      },
      {
        styleNo: 'MS26AW001',
        color: '焦糖棕',
        size: 'L',
        plannedQty: 4,
        pickedQty: 4,
        shippedQty: 4,
        receivedQty: 4,
      },
      {
        styleNo: 'MS26AW001',
        color: '奶油杏',
        size: 'M',
        plannedQty: 4,
        pickedQty: 4,
        shippedQty: 4,
        receivedQty: 4,
      },
      {
        styleNo: 'MS26AW002',
        color: '燕麦白',
        size: 'M',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 3,
      },
      {
        styleNo: 'MS26AW003',
        color: '雾霾蓝',
        size: 'M',
        plannedQty: 5,
        pickedQty: 5,
        shippedQty: 5,
        receivedQty: 5,
      },
      {
        styleNo: 'MS26AW004',
        color: '黑色',
        size: 'M',
        plannedQty: 5,
        pickedQty: 5,
        shippedQty: 5,
        receivedQty: 5,
      },
      {
        styleNo: 'MS26SS005',
        color: '奶油杏',
        size: 'M',
        plannedQty: 4,
        pickedQty: 4,
        shippedQty: 4,
        receivedQty: 4,
      },
      {
        styleNo: 'MS26AW006',
        color: '焦糖棕',
        size: 'M',
        plannedQty: 4,
        pickedQty: 4,
        shippedQty: 4,
        receivedQty: 4,
      },
    ],
  },
  {
    id: 'seed-transfer-2',
    transferNo: 'TR-SEED-0002',
    toStoreCode: 'S002',
    status: 'RECEIVED',
    remark: '湖滨银泰店秋冬铺货',
    createdDaysAgo: 101,
    shippedDaysAgo: 100,
    receivedDaysAgo: 99,
    items: [
      {
        styleNo: 'MS26AW001',
        color: '焦糖棕',
        size: 'M',
        plannedQty: 4,
        pickedQty: 4,
        shippedQty: 4,
        receivedQty: 4,
      },
      {
        styleNo: 'MS26AW002',
        color: '藏青',
        size: 'M',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 3,
      },
      {
        styleNo: 'MS26AW003',
        color: '酒红',
        size: 'M',
        plannedQty: 4,
        pickedQty: 4,
        shippedQty: 4,
        receivedQty: 4,
      },
      {
        styleNo: 'MS26AW004',
        color: '焦糖棕',
        size: 'S',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 3,
      },
      {
        styleNo: 'MS26SS005',
        color: '墨绿',
        size: 'S',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 3,
      },
      {
        styleNo: 'MS26AW006',
        color: '灰咖',
        size: 'M',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 3,
      },
    ],
  },
  {
    id: 'seed-transfer-3',
    transferNo: 'TR-SEED-0003',
    toStoreCode: 'S003',
    status: 'SHIPPED',
    remark: '城西银泰店首铺，运输在途',
    createdDaysAgo: 4,
    shippedDaysAgo: 2,
    items: [
      {
        styleNo: 'MS26AW001',
        color: '奶油杏',
        size: 'S',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 0,
      },
      {
        styleNo: 'MS26AW002',
        color: '燕麦白',
        size: 'S',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 0,
      },
      {
        styleNo: 'MS26AW003',
        color: '雾霾蓝',
        size: 'L',
        plannedQty: 4,
        pickedQty: 4,
        shippedQty: 4,
        receivedQty: 0,
      },
      {
        styleNo: 'MS26AW004',
        color: '黑色',
        size: 'S',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 0,
      },
      {
        styleNo: 'MS26AW006',
        color: '焦糖棕',
        size: 'S',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 0,
      },
    ],
  },
  {
    id: 'seed-transfer-4',
    transferNo: 'TR-SEED-0004',
    toStoreCode: 'S004',
    status: 'PICKING',
    remark: '万象城店首铺，总仓拣货中',
    createdDaysAgo: 3,
    items: [
      {
        styleNo: 'MS26AW001',
        color: '焦糖棕',
        size: 'M',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 0,
        receivedQty: 0,
      },
      {
        styleNo: 'MS26AW002',
        color: '藏青',
        size: 'M',
        plannedQty: 2,
        pickedQty: 0,
        shippedQty: 0,
        receivedQty: 0,
      },
      {
        styleNo: 'MS26SS005',
        color: '奶油杏',
        size: 'M',
        plannedQty: 3,
        pickedQty: 0,
        shippedQty: 0,
        receivedQty: 0,
      },
    ],
  },
  {
    id: 'seed-transfer-5',
    transferNo: 'TR-SEED-0005',
    toStoreCode: 'S005',
    status: 'RECEIVED',
    remark: '来福士店补货，收货少 1 件已挂差异',
    createdDaysAgo: 61,
    shippedDaysAgo: 60,
    receivedDaysAgo: 59,
    items: [
      {
        styleNo: 'MS26AW003',
        color: '雾霾蓝',
        size: 'M',
        plannedQty: 4,
        pickedQty: 4,
        shippedQty: 4,
        receivedQty: 4,
      },
      {
        styleNo: 'MS26AW004',
        color: '黑色',
        size: 'M',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 2,
        differenceReason: '运输途中少件，已报总部核查',
      },
    ],
  },
  {
    id: 'seed-transfer-6',
    transferNo: 'TR-SEED-0006',
    toStoreCode: 'S006',
    status: 'CLOSED',
    remark: '龙湖天街店秋冬铺货',
    createdDaysAgo: 111,
    shippedDaysAgo: 110,
    receivedDaysAgo: 109,
    closedDaysAgo: 108,
    items: [
      {
        styleNo: 'MS26AW001',
        color: '奶油杏',
        size: 'M',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 3,
      },
      {
        styleNo: 'MS26AW002',
        color: '燕麦白',
        size: 'L',
        plannedQty: 2,
        pickedQty: 2,
        shippedQty: 2,
        receivedQty: 2,
      },
      {
        styleNo: 'MS26AW003',
        color: '酒红',
        size: 'L',
        plannedQty: 3,
        pickedQty: 3,
        shippedQty: 3,
        receivedQty: 3,
      },
      {
        styleNo: 'MS26SS005',
        color: '墨绿',
        size: 'M',
        plannedQty: 2,
        pickedQty: 2,
        shippedQty: 2,
        receivedQty: 2,
      },
      {
        styleNo: 'MS26AW006',
        color: '灰咖',
        size: 'S',
        plannedQty: 2,
        pickedQty: 2,
        shippedQty: 2,
        receivedQty: 2,
      },
    ],
  },
  {
    id: 'seed-transfer-7',
    transferNo: 'TR-SEED-0007',
    toStoreCode: 'S007',
    status: 'DRAFT',
    remark: '远洋乐堤港店开业草稿单',
    createdDaysAgo: 1,
    items: [
      {
        styleNo: 'MS26AW004',
        color: '焦糖棕',
        size: 'M',
        plannedQty: 3,
        pickedQty: 0,
        shippedQty: 0,
        receivedQty: 0,
      },
      {
        styleNo: 'MS26AW006',
        color: '焦糖棕',
        size: 'M',
        plannedQty: 3,
        pickedQty: 0,
        shippedQty: 0,
        receivedQty: 0,
      },
    ],
  },
];

type OrderItemDef = { styleNo: string; color: string; size: string; quantity: number };
type OrderDef = {
  id: string;
  orderNo: string;
  storeCode: string;
  employeeId: string;
  userId?: string;
  contactId?: string;
  customerName?: string;
  status: 'PENDING' | 'PAID' | 'COMPLETED' | 'CANCELLED';
  daysAgo: number;
  minutesOffset?: number;
  offlinePaymentMethod?: 'CASH' | 'ALIPAY';
  items: OrderItemDef[];
  remark?: string;
};

const ORDERS: OrderDef[] = [
  {
    id: 'seed-order-01',
    orderNo: 'SO-SEED-0001',
    storeCode: 'S001',
    employeeId: 'seed-emp-01',
    userId: 'seed-user-03',
    customerName: '林悦',
    status: 'COMPLETED',
    daysAgo: 115,
    offlinePaymentMethod: 'ALIPAY',
    items: [{ styleNo: 'MS26AW001', color: '焦糖棕', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-02',
    orderNo: 'SO-SEED-0002',
    storeCode: 'S001',
    employeeId: 'seed-emp-01',
    contactId: 'seed-contact-01',
    customerName: '顾念',
    status: 'COMPLETED',
    daysAgo: 105,
    offlinePaymentMethod: 'CASH',
    items: [{ styleNo: 'MS26AW002', color: '燕麦白', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-03',
    orderNo: 'SO-SEED-0003',
    storeCode: 'S001',
    employeeId: 'seed-emp-01',
    userId: 'seed-user-03',
    customerName: '林悦',
    status: 'COMPLETED',
    daysAgo: 75,
    offlinePaymentMethod: 'ALIPAY',
    items: [{ styleNo: 'MS26AW003', color: '雾霾蓝', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-04',
    orderNo: 'SO-SEED-0004',
    storeCode: 'S002',
    employeeId: 'seed-emp-03',
    userId: 'seed-user-02',
    customerName: '测试用户2',
    status: 'COMPLETED',
    daysAgo: 55,
    offlinePaymentMethod: 'CASH',
    items: [{ styleNo: 'MS26AW001', color: '焦糖棕', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-05',
    orderNo: 'SO-SEED-0005',
    storeCode: 'S001',
    employeeId: 'seed-emp-02',
    userId: 'seed-user-04',
    customerName: '苏晴',
    status: 'COMPLETED',
    daysAgo: 50,
    offlinePaymentMethod: 'ALIPAY',
    items: [
      { styleNo: 'MS26AW001', color: '奶油杏', size: 'M', quantity: 1 },
      { styleNo: 'MS26AW004', color: '黑色', size: 'M', quantity: 1 },
    ],
  },
  {
    id: 'seed-order-06',
    orderNo: 'SO-SEED-0006',
    storeCode: 'S002',
    employeeId: 'seed-emp-04',
    userId: 'seed-user-02',
    customerName: '测试用户2',
    status: 'COMPLETED',
    daysAgo: 42,
    offlinePaymentMethod: 'ALIPAY',
    items: [{ styleNo: 'MS26AW004', color: '焦糖棕', size: 'S', quantity: 1 }],
  },
  {
    id: 'seed-order-07',
    orderNo: 'SO-SEED-0007',
    storeCode: 'S001',
    employeeId: 'seed-emp-01',
    userId: 'seed-user-04',
    customerName: '苏晴',
    status: 'COMPLETED',
    daysAgo: 30,
    offlinePaymentMethod: 'CASH',
    items: [{ styleNo: 'MS26SS005', color: '奶油杏', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-08',
    orderNo: 'SO-SEED-0008',
    storeCode: 'S006',
    employeeId: 'seed-emp-08',
    contactId: 'seed-contact-02',
    customerName: '许诺',
    status: 'COMPLETED',
    daysAgo: 26,
    offlinePaymentMethod: 'ALIPAY',
    items: [{ styleNo: 'MS26AW001', color: '奶油杏', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-09',
    orderNo: 'SO-SEED-0009',
    storeCode: 'S002',
    employeeId: 'seed-emp-03',
    userId: 'seed-user-05',
    customerName: '赵曼',
    status: 'COMPLETED',
    daysAgo: 22,
    offlinePaymentMethod: 'CASH',
    items: [{ styleNo: 'MS26AW003', color: '酒红', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-10',
    orderNo: 'SO-SEED-0010',
    storeCode: 'S005',
    employeeId: 'seed-emp-07',
    userId: 'seed-user-08',
    customerName: '唐宁',
    status: 'COMPLETED',
    daysAgo: 18,
    offlinePaymentMethod: 'ALIPAY',
    items: [
      { styleNo: 'MS26AW003', color: '雾霾蓝', size: 'M', quantity: 1 },
      { styleNo: 'MS26AW004', color: '黑色', size: 'M', quantity: 1 },
    ],
  },
  {
    id: 'seed-order-11',
    orderNo: 'SO-SEED-0011',
    storeCode: 'S001',
    employeeId: 'seed-emp-01',
    contactId: 'seed-contact-01',
    customerName: '顾念',
    status: 'COMPLETED',
    daysAgo: 12,
    offlinePaymentMethod: 'CASH',
    items: [{ styleNo: 'MS26AW006', color: '焦糖棕', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-12',
    orderNo: 'SO-SEED-0012',
    storeCode: 'S002',
    employeeId: 'seed-emp-04',
    userId: 'seed-user-03',
    customerName: '林悦',
    status: 'COMPLETED',
    daysAgo: 8,
    offlinePaymentMethod: 'ALIPAY',
    items: [{ styleNo: 'MS26AW006', color: '灰咖', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-13',
    orderNo: 'SO-SEED-0013',
    storeCode: 'S001',
    employeeId: 'seed-emp-01',
    userId: 'seed-user-01',
    customerName: '测试用户',
    status: 'COMPLETED',
    daysAgo: 4,
    offlinePaymentMethod: 'ALIPAY',
    items: [{ styleNo: 'MS26AW002', color: '燕麦白', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-14',
    orderNo: 'SO-SEED-0014',
    storeCode: 'S006',
    employeeId: 'seed-emp-08',
    userId: 'seed-user-05',
    customerName: '赵曼',
    status: 'COMPLETED',
    daysAgo: 3,
    offlinePaymentMethod: 'CASH',
    items: [{ styleNo: 'MS26AW002', color: '燕麦白', size: 'L', quantity: 1 }],
  },
  {
    id: 'seed-order-15',
    orderNo: 'SO-SEED-0015',
    storeCode: 'S001',
    employeeId: 'seed-emp-01',
    userId: 'seed-user-04',
    customerName: '苏晴',
    status: 'PAID',
    daysAgo: 2,
    offlinePaymentMethod: 'ALIPAY',
    items: [{ styleNo: 'MS26AW001', color: '焦糖棕', size: 'L', quantity: 1 }],
  },
  {
    id: 'seed-order-16',
    orderNo: 'SO-SEED-0016',
    storeCode: 'S002',
    employeeId: 'seed-emp-03',
    userId: 'seed-user-06',
    customerName: '王蕾',
    status: 'COMPLETED',
    daysAgo: 1,
    offlinePaymentMethod: 'CASH',
    items: [{ styleNo: 'MS26SS005', color: '墨绿', size: 'S', quantity: 1 }],
  },
  {
    id: 'seed-order-17',
    orderNo: 'SO-SEED-0017',
    storeCode: 'S001',
    employeeId: 'seed-emp-01',
    userId: 'seed-user-01',
    customerName: '测试用户',
    status: 'PAID',
    daysAgo: 0,
    minutesOffset: 20,
    offlinePaymentMethod: 'ALIPAY',
    items: [{ styleNo: 'MS26AW004', color: '黑色', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-18',
    orderNo: 'SO-SEED-0018',
    storeCode: 'S001',
    employeeId: 'seed-emp-01',
    userId: 'seed-user-02',
    customerName: '测试用户2',
    status: 'PENDING',
    daysAgo: 0,
    minutesOffset: 5,
    items: [{ styleNo: 'MS26AW003', color: '雾霾蓝', size: 'M', quantity: 1 }],
  },
  {
    id: 'seed-order-19',
    orderNo: 'SO-SEED-0019',
    storeCode: 'S001',
    employeeId: 'seed-emp-01',
    status: 'CANCELLED',
    daysAgo: 6,
    items: [{ styleNo: 'MS26AW001', color: '奶油杏', size: 'M', quantity: 1 }],
    remark: '顾客临时改选其他款，已取消释放库存',
  },
  {
    id: 'seed-order-20',
    orderNo: 'SO-SEED-0020',
    storeCode: 'S006',
    employeeId: 'seed-emp-08',
    contactId: 'seed-contact-02',
    customerName: '许诺',
    status: 'PENDING',
    daysAgo: 0,
    minutesOffset: 30,
    items: [{ styleNo: 'MS26AW003', color: '酒红', size: 'L', quantity: 1 }],
  },
  {
    id: 'seed-order-21',
    orderNo: 'SO-SEED-0021',
    storeCode: 'S002',
    employeeId: 'seed-emp-03',
    userId: 'seed-user-07',
    customerName: '沈迟',
    status: 'COMPLETED',
    daysAgo: 98,
    offlinePaymentMethod: 'CASH',
    items: [{ styleNo: 'MS26AW004', color: '焦糖棕', size: 'S', quantity: 1 }],
  },
];

// ============================================
// 主入口
// ============================================

export async function seedRetailDemo(prisma: PrismaClient): Promise<void> {
  console.log('Seeding retail demo data (M1–M5)...');
  const now = new Date();

  const admin =
    (await prisma.admin.findUnique({ where: { email: 'superadmin@example.com' } })) ??
    (await prisma.admin.findUnique({ where: { email: 'admin@example.com' } }));
  const adminId = admin?.id ?? null;
  if (!adminId) {
    console.warn('⚠️  未找到管理员账号，跳过零售演示数据');
    return;
  }

  // ── 1. 门店（总仓由迁移预置，code='CENTRAL'）─────────────────
  const central = await prisma.store.findFirst({
    where: { type: 'WAREHOUSE', deletedAt: null },
  });
  if (!central) {
    throw new Error('未找到总仓（Store.type=WAREHOUSE），请先执行迁移');
  }
  const storeByCode = new Map<string, string>([['CENTRAL', central.id]]);
  for (const s of STORES) {
    const row = await prisma.store.upsert({
      where: { id: s.id },
      update: {
        name: s.name,
        code: s.code,
        address: s.address,
        phone: s.phone,
        status: 'ACTIVE',
        type: 'SHOP',
        sort: s.sort,
        deletedAt: null,
      },
      create: {
        id: s.id,
        name: s.name,
        code: s.code,
        address: s.address,
        phone: s.phone,
        status: 'ACTIVE',
        type: 'SHOP',
        sort: s.sort,
        createdById: adminId,
      },
    });
    storeByCode.set(s.code, row.id);
  }
  console.log(`✅ Seeded ${STORES.length} stores (+ central warehouse)`);

  // ── 2. 员工与员工端邀请码 ──────────────────────────────────
  const employeeIds = new Set<string>();
  for (const e of EMPLOYEES) {
    const storeId = storeByCode.get(e.storeCode)!;
    await prisma.employee.upsert({
      where: { id: e.id },
      update: {
        name: e.name,
        title: e.title,
        bio: e.bio,
        skills: e.skills,
        storeId,
        sort: e.sort,
        isActive: true,
      },
      create: {
        id: e.id,
        name: e.name,
        title: e.title,
        bio: e.bio,
        skills: e.skills,
        storeId,
        sort: e.sort,
        isActive: true,
        ...(e.devOpenid ? { wechatOpenid: `dev:${e.devOpenid}`, boundAt: daysAgo(now, 30) } : {}),
        createdById: adminId,
        updatedById: adminId,
      },
    });
    employeeIds.add(e.id);

    if (e.inviteCode) {
      await prisma.staffInvite.upsert({
        where: { id: `seed-invite-${e.id}` },
        update: {
          storeId,
          expiresAt: new Date(now.getTime() + 30 * DAY_MS),
        },
        create: {
          id: `seed-invite-${e.id}`,
          code: e.inviteCode,
          employeeId: e.id,
          storeId,
          expiresAt: new Date(now.getTime() + 30 * DAY_MS),
          createdById: adminId,
        },
      });
    }
  }
  console.log(`✅ Seeded ${EMPLOYEES.length} employees (+ staff invites)`);

  // ── 3. 顾客（User + Contact）与客户记忆 / 顾问归属 ──────────
  const existingUsers = await prisma.user.findMany({
    where: { username: { in: ['user', 'user2'] } },
    select: { id: true, username: true },
  });
  const userByName = new Map(existingUsers.map((u) => [u.username!, u.id]));
  if (!userByName.get('user')) {
    const u = await prisma.user.create({
      data: {
        username: 'user',
        email: 'user@example.com',
        nickname: '测试用户',
        phone: '13800138000',
      },
    });
    userByName.set('user', u.id);
  }
  if (!userByName.get('user2')) {
    const u = await prisma.user.create({
      data: { username: 'user2', email: 'user2@example.com', nickname: '测试用户2' },
    });
    userByName.set('user2', u.id);
  }
  const userIds: Record<string, string> = {
    'seed-user-01': userByName.get('user')!,
    'seed-user-02': userByName.get('user2')!,
  };

  const extraUsers = [
    { id: 'seed-user-03', username: 'customer_lin', nickname: '林悦', phone: '13800010003' },
    { id: 'seed-user-04', username: 'customer_su', nickname: '苏晴', phone: '13800010004' },
    { id: 'seed-user-05', username: 'customer_zhao', nickname: '赵曼', phone: '13800010005' },
    { id: 'seed-user-06', username: 'customer_wang', nickname: '王蕾', phone: '13800010006' },
    { id: 'seed-user-07', username: 'customer_shen', nickname: '沈迟', phone: '13800010007' },
    { id: 'seed-user-08', username: 'customer_tang', nickname: '唐宁', phone: '13800010008' },
  ];
  for (const u of extraUsers) {
    await prisma.user.upsert({
      where: { id: u.id },
      update: { username: u.username, nickname: u.nickname, phone: u.phone },
      create: { id: u.id, username: u.username, nickname: u.nickname, phone: u.phone },
    });
    userIds[u.id] = u.id;
  }

  const contacts = [
    {
      id: 'seed-contact-01',
      openId: 'seed-contact-open-01',
      externalUserId: 'seed-ext-01',
      nickname: '顾念',
      phone: '13900020001',
      ownerEmployeeId: 'seed-emp-01',
    },
    {
      id: 'seed-contact-02',
      openId: 'seed-contact-open-02',
      externalUserId: 'seed-ext-02',
      nickname: '许诺',
      phone: '13900020002',
      ownerEmployeeId: 'seed-emp-08',
    },
  ];
  for (const c of contacts) {
    await prisma.contact.upsert({
      where: { id: c.id },
      update: {
        openId: c.openId,
        externalUserId: c.externalUserId,
        nickname: c.nickname,
        phone: c.phone,
        ownerEmployeeId: c.ownerEmployeeId,
        status: 'CONVERTED',
        convertedAt: daysAgo(now, 60),
      },
      create: {
        id: c.id,
        openId: c.openId,
        externalUserId: c.externalUserId,
        nickname: c.nickname,
        phone: c.phone,
        ownerEmployeeId: c.ownerEmployeeId,
        status: 'CONVERTED',
        convertedAt: daysAgo(now, 60),
      },
    });
  }

  const memories: Array<{
    id: string;
    userId?: string;
    contactId?: string;
    type: 'PREFERENCE' | 'TABOO' | 'CYCLE' | 'HISTORY' | 'CONTEXT' | 'AUTHORIZATION';
    subject: string;
    content: string;
    confidence: number;
    weight: number;
    sourceType: string;
    sourceRef?: string;
  }> = [
    {
      id: 'seed-mem-01',
      userId: userIds['seed-user-03'],
      type: 'PREFERENCE',
      subject: '款式偏好',
      content: '偏爱收腰连衣裙和焦糖棕色系，M 码合身。',
      confidence: 0.95,
      weight: 4,
      sourceType: 'tryon',
      sourceRef: 'seed-emp-01',
    },
    {
      id: 'seed-mem-02',
      userId: userIds['seed-user-04'],
      type: 'PREFERENCE',
      subject: '尺码偏好',
      content: '下装建议选 S 码，阔腿裤腰围略大。',
      confidence: 0.9,
      weight: 3,
      sourceType: 'tryon',
      sourceRef: 'seed-emp-02',
    },
    {
      id: 'seed-mem-03',
      userId: userIds['seed-user-01'],
      type: 'CONTEXT',
      subject: '穿搭场景',
      content: '通勤为主，偏好低调有质感的基础款。',
      confidence: 0.85,
      weight: 3,
      sourceType: 'manual',
      sourceRef: adminId,
    },
    {
      id: 'seed-mem-04',
      contactId: 'seed-contact-02',
      type: 'PREFERENCE',
      subject: '颜色偏好',
      content: '喜欢奶油杏和雾霾蓝等低饱和色。',
      confidence: 0.9,
      weight: 3,
      sourceType: 'manual',
      sourceRef: adminId,
    },
    {
      id: 'seed-mem-05',
      userId: userIds['seed-user-02'],
      type: 'PREFERENCE',
      subject: '风格偏好',
      content: '偏爱基础款，复购频次高。',
      confidence: 0.88,
      weight: 3,
      sourceType: 'manual',
      sourceRef: adminId,
    },
    {
      id: 'seed-mem-06',
      contactId: 'seed-contact-01',
      type: 'HISTORY',
      subject: '上次购买',
      content: '曾购买双面呢中长款大衣燕麦白 M 码。',
      confidence: 0.92,
      weight: 3,
      sourceType: 'manual',
      sourceRef: adminId,
    },
    {
      id: 'seed-mem-07',
      userId: userIds['seed-user-05'],
      type: 'PREFERENCE',
      subject: '颜色偏好',
      content: '偏好酒红色系，关注针织品类。',
      confidence: 0.87,
      weight: 3,
      sourceType: 'manual',
      sourceRef: adminId,
    },
  ];
  for (const m of memories) {
    const stableKey = `${m.type}:${m.subject.trim().toLowerCase()}`;
    const data = {
      userId: m.userId ?? null,
      contactId: m.contactId ?? null,
      type: m.type,
      subject: m.subject,
      content: m.content,
      confidence: m.confidence,
      weight: m.weight,
      status: 'ACTIVE' as const,
      sourceType: m.sourceType,
      sourceRef: m.sourceRef ?? null,
      stableKey,
    };
    const uniqueWhere = m.userId
      ? { userId_stableKey: { userId: m.userId, stableKey } }
      : { contactId_stableKey: { contactId: m.contactId!, stableKey } };
    const existing = await prisma.contactMemory.findUnique({ where: uniqueWhere as any });
    if (existing) {
      await prisma.contactMemory.update({ where: { id: existing.id }, data });
    } else {
      await prisma.contactMemory.create({ data: { ...data, id: m.id } });
    }
  }

  // 顾问归属（门店成交后指向卖方，铁律 5）
  const advisorAssignments = [
    {
      id: 'seed-adv-01',
      subjectType: 'USER' as const,
      subjectId: userIds['seed-user-03'],
      employeeId: 'seed-emp-01',
    },
    {
      id: 'seed-adv-02',
      subjectType: 'USER' as const,
      subjectId: userIds['seed-user-02'],
      employeeId: 'seed-emp-04',
    },
    {
      id: 'seed-adv-03',
      subjectType: 'USER' as const,
      subjectId: userIds['seed-user-04'],
      employeeId: 'seed-emp-02',
    },
  ];
  for (const a of advisorAssignments) {
    await prisma.advisorAssignment.upsert({
      where: { id: a.id },
      update: { employeeId: a.employeeId, status: 'ACTIVE' },
      create: {
        id: a.id,
        subjectType: a.subjectType,
        subjectId: a.subjectId,
        employeeId: a.employeeId,
        status: 'ACTIVE',
        source: 'STORE_SALE',
        reason: 'OWNER',
      },
    });
  }
  console.log('✅ Seeded customers, contact memories and advisor assignments');

  // ── 4. 商品与 SKU ─────────────────────────────────────────
  const skuIdByKey = new Map<string, string>();
  const skuCodeByKey = new Map<string, string>();
  const skuId = (styleNo: string, color: string, size: string) => {
    const id = skuIdByKey.get(`${styleNo}|${color}|${size}`);
    if (!id) throw new Error(`seed sku not found: ${styleNo} ${color} ${size}`);
    return id;
  };
  const skuCodeOf = (styleNo: string, color: string, size: string) => {
    const code = skuCodeByKey.get(`${styleNo}|${color}|${size}`);
    if (!code) throw new Error(`seed skuCode not found: ${styleNo} ${color} ${size}`);
    return code;
  };

  for (const p of PRODUCTS) {
    const pricedAt = p.priced
      ? p.id === 'seed-prod-01' || p.id === 'seed-prod-02'
        ? daysAgo(now, 137)
        : p.id === 'seed-prod-08'
          ? daysAgo(now, 19)
          : daysAgo(now, 133)
      : null;
    await prisma.product.upsert({
      where: { id: p.id },
      update: {
        name: p.name,
        slug: p.slug,
        styleNo: p.styleNo,
        description: p.description,
        shortDescription: p.description,
        category: p.category,
        season: p.season,
        costFen: p.costFen,
        priceFen: p.priceFen,
        pricedAt,
        status: p.status,
        sort: 0,
        deletedAt: null,
      },
      create: {
        id: p.id,
        name: p.name,
        slug: p.slug,
        styleNo: p.styleNo,
        description: p.description,
        shortDescription: p.description,
        category: p.category,
        season: p.season,
        costFen: p.costFen,
        priceFen: p.priceFen,
        pricedAt,
        status: p.status,
        billingCycle: 'ONE_TIME',
        createdById: adminId,
        updatedById: adminId,
      },
    });

    let sort = 0;
    for (const color of p.colors) {
      for (const size of color.sizes) {
        const id = `seed-sku-${p.styleNo}-${color.name}-${size}`;
        const skuCode = `${p.styleNo}-${color.name}-${size}`;
        await prisma.productSku.upsert({
          where: { id },
          update: {
            productId: p.id,
            skuCode,
            color: color.name,
            size,
            costFen: p.costFen,
            priceFen: null,
            status: 'ACTIVE',
            isPlaceholder: false,
            sort,
            deletedAt: null,
          },
          create: {
            id,
            productId: p.id,
            skuCode,
            color: color.name,
            size,
            costFen: p.costFen,
            priceFen: null,
            status: 'ACTIVE',
            isPlaceholder: false,
            sort,
          },
        });
        skuIdByKey.set(`${p.styleNo}|${color.name}|${size}`, id);
        skuCodeByKey.set(`${p.styleNo}|${color.name}|${size}`, skuCode);
        sort += 1;
      }
    }
  }
  console.log(`✅ Seeded ${PRODUCTS.length} products and SKUs`);

  // ── 5. 库存流水辅助（只追加、可重复执行）────────────────────
  const applySeedMovement = async (input: {
    type:
      | 'PURCHASE_IN'
      | 'TRANSFER_OUT'
      | 'TRANSFER_IN'
      | 'SALE'
      | 'SALE_RELEASE'
      | 'RETURN'
      | 'ADJUST';
    locationId: string;
    skuId: string;
    delta: number;
    sourceType: 'ORDER' | 'TRANSFER' | 'STOCKTAKE' | 'IMPORT' | 'PURCHASE';
    sourceId: string;
    sourceNo?: string;
    unitCostFen?: number;
    operatorType?: string;
    operatorId?: string;
    remark?: string;
    createdAt: Date;
  }) => {
    const existing = await prisma.stockMovement.findUnique({
      where: {
        sourceType_sourceId_type_skuId: {
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          type: input.type,
          skuId: input.skuId,
        },
      },
    });
    if (existing) return;

    const balance = await prisma.stockBalance.findUnique({
      where: { locationId_skuId: { locationId: input.locationId, skuId: input.skuId } },
    });
    const next = (balance?.quantity ?? 0) + input.delta;
    if (next < 0) {
      throw new Error(
        `seed 库存不足：location=${input.locationId} sku=${input.skuId} balance=${balance?.quantity ?? 0} delta=${input.delta}`,
      );
    }
    await prisma.stockBalance.upsert({
      where: { locationId_skuId: { locationId: input.locationId, skuId: input.skuId } },
      update: { quantity: next },
      create: { locationId: input.locationId, skuId: input.skuId, quantity: next },
    });
    await prisma.stockMovement.create({
      data: {
        type: input.type,
        locationId: input.locationId,
        skuId: input.skuId,
        quantity: input.delta,
        balanceAfter: next,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        sourceNo: input.sourceNo ?? null,
        unitCostFen: input.unitCostFen ?? null,
        operatorType: input.operatorType ?? null,
        operatorId: input.operatorId ?? null,
        remark: input.remark ?? null,
        createdAt: input.createdAt,
      },
    });
  };

  // ── 6. 期初导入（总仓）─────────────────────────────────────
  const importBatchId = 'seed-import-0001';
  await applySeedMovement({
    type: 'ADJUST',
    locationId: central.id,
    skuId: skuId('MS26AW001', '焦糖棕', 'S'),
    delta: 5,
    sourceType: 'IMPORT',
    sourceId: importBatchId,
    sourceNo: 'IMP-SEED-0001',
    unitCostFen: fen(268),
    operatorType: 'ADMIN',
    operatorId: adminId,
    remark: '期初导入',
    createdAt: daysAgo(now, 145),
  });
  await applySeedMovement({
    type: 'ADJUST',
    locationId: central.id,
    skuId: skuId('MS26AW002', '藏青', 'XL'),
    delta: 2,
    sourceType: 'IMPORT',
    sourceId: importBatchId,
    sourceNo: 'IMP-SEED-0001',
    unitCostFen: fen(425),
    operatorType: 'ADMIN',
    operatorId: adminId,
    remark: '期初导入',
    createdAt: daysAgo(now, 145),
  });
  console.log('✅ Seeded opening stock import');

  // ── 7. 采购单 / 条目 / 明细 / 入库批次 / 采购入库流水 ──────
  for (const po of PURCHASE_ORDERS) {
    const productByStyle = new Map(PRODUCTS.map((p) => [p.styleNo, p]));
    let totalQuantity = 0;
    let totalAmountFen = 0;
    for (const line of po.lines) {
      const product = productByStyle.get(line.styleNo);
      const unitCostFen = product?.costFen ?? DRAFT_NEW_STYLE_COST[line.styleNo]?.costFen ?? 0;
      for (const item of line.items) {
        totalQuantity += item.qty;
        totalAmountFen += item.qty * unitCostFen;
      }
    }
    const hasSkus = po.status !== 'DRAFT';
    await prisma.purchaseOrder.upsert({
      where: { id: po.id },
      update: {
        orderNo: po.orderNo,
        status: po.status,
        supplierName: po.supplierName,
        remark: po.remark,
        totalQuantity,
        totalAmountFen,
        submittedAt: po.submittedDaysAgo !== undefined ? daysAgo(now, po.submittedDaysAgo) : null,
        receivedAt:
          po.status === 'RECEIVED'
            ? po.receivedDaysAgo !== undefined
              ? daysAgo(now, po.receivedDaysAgo)
              : null
            : null,
        cancelledAt: null,
        updatedById: adminId,
      },
      create: {
        id: po.id,
        orderNo: po.orderNo,
        status: po.status,
        supplierName: po.supplierName,
        remark: po.remark,
        totalQuantity,
        totalAmountFen,
        createdById: adminId,
        updatedById: adminId,
        submittedAt: po.submittedDaysAgo !== undefined ? daysAgo(now, po.submittedDaysAgo) : null,
        receivedAt:
          po.status === 'RECEIVED'
            ? po.receivedDaysAgo !== undefined
              ? daysAgo(now, po.receivedDaysAgo)
              : null
            : null,
        createdAt: daysAgo(now, (po.submittedDaysAgo ?? 6) + 1),
      },
    });

    const receipt = po.receipt;
    if (receipt) {
      await prisma.purchaseReceipt.upsert({
        where: { id: receipt.id },
        update: {
          receiptNo: receipt.receiptNo,
          purchaseOrderId: po.id,
          operatorId: adminId,
          remark: receipt.remark,
          createdAt: daysAgo(now, receipt.daysAgo),
        },
        create: {
          id: receipt.id,
          receiptNo: receipt.receiptNo,
          purchaseOrderId: po.id,
          operatorId: adminId,
          remark: receipt.remark,
          createdAt: daysAgo(now, receipt.daysAgo),
        },
      });
    }

    for (let li = 0; li < po.lines.length; li++) {
      const line = po.lines[li];
      const product = productByStyle.get(line.styleNo);
      const name = product?.name ?? DRAFT_NEW_STYLE_COST[line.styleNo]?.name ?? line.styleNo;
      const unitCostFen = product?.costFen ?? DRAFT_NEW_STYLE_COST[line.styleNo]?.costFen ?? 0;
      const lineId = `${po.id}-line-${li + 1}`;
      await prisma.purchaseOrderLine.upsert({
        where: { id: lineId },
        update: {
          purchaseOrderId: po.id,
          styleNo: line.styleNo,
          name,
          color: line.color,
          unitCostFen,
          sort: li,
        },
        create: {
          id: lineId,
          purchaseOrderId: po.id,
          styleNo: line.styleNo,
          name,
          color: line.color,
          unitCostFen,
          sort: li,
        },
      });

      for (let ii = 0; ii < line.items.length; ii++) {
        const item = line.items[ii];
        const itemId = `${po.id}-item-${li + 1}-${ii + 1}`;
        const sku = hasSkus ? skuId(line.styleNo, line.color, item.size) : null;
        const skuCode = hasSkus ? skuCodeOf(line.styleNo, line.color, item.size) : null;
        const recv = receipt?.received[li]?.[item.size];
        const receivedQty = recv?.qty ?? 0;
        const defectiveQty = recv?.defective ?? 0;

        await prisma.purchaseOrderItem.upsert({
          where: { id: itemId },
          update: {
            purchaseOrderId: po.id,
            lineId,
            styleNo: line.styleNo,
            name,
            color: line.color,
            size: item.size,
            skuCode,
            skuId: sku,
            expectedQty: item.qty,
            receivedQty,
            defectiveQty,
            costFen: unitCostFen,
            sort: ii,
          },
          create: {
            id: itemId,
            purchaseOrderId: po.id,
            lineId,
            styleNo: line.styleNo,
            name,
            color: line.color,
            size: item.size,
            skuCode,
            skuId: sku,
            expectedQty: item.qty,
            receivedQty,
            defectiveQty,
            costFen: unitCostFen,
            sort: ii,
          },
        });

        if (receipt && recv && (receivedQty > 0 || defectiveQty > 0)) {
          const receiptItemId = `${receipt.id}-item-${li + 1}-${ii + 1}`;
          await prisma.purchaseReceiptItem.upsert({
            where: { id: receiptItemId },
            update: {
              receiptId: receipt.id,
              purchaseOrderItemId: itemId,
              skuId: sku,
              quantity: receivedQty,
              defectiveQty,
              defectReason: recv.reason ?? null,
              isOverage: false,
              createdAt: daysAgo(now, receipt.daysAgo),
            },
            create: {
              id: receiptItemId,
              receiptId: receipt.id,
              purchaseOrderItemId: itemId,
              skuId: sku,
              quantity: receivedQty,
              defectiveQty,
              defectReason: recv.reason ?? null,
              isOverage: false,
              createdAt: daysAgo(now, receipt.daysAgo),
            },
          });
        }

        if (receipt && recv && receivedQty > 0 && sku) {
          await applySeedMovement({
            type: 'PURCHASE_IN',
            locationId: central.id,
            skuId: sku,
            delta: receivedQty,
            sourceType: 'PURCHASE',
            sourceId: receipt.id,
            sourceNo: receipt.receiptNo,
            unitCostFen,
            operatorType: 'ADMIN',
            operatorId: adminId,
            remark: `采购入库 ${po.orderNo}`,
            createdAt: daysAgo(now, receipt.daysAgo, li * 2 + ii),
          });
        }
      }
    }
  }

  // 等待收货采购单的入库总状态（RECEIVED 的 receivedAt 已在上面写入）
  await prisma.purchaseOrder.update({
    where: { id: 'seed-po-3' },
    data: { receivedAt: daysAgo(now, 8) },
  });
  console.log(`✅ Seeded ${PURCHASE_ORDERS.length} purchase orders (+ receipts)`);

  // ── 8. 调拨单与在途/收货库存流水 ────────────────────────────
  for (const t of TRANSFERS) {
    const toLocationId = storeByCode.get(t.toStoreCode)!;
    const shippedAt = t.shippedDaysAgo !== undefined ? daysAgo(now, t.shippedDaysAgo) : null;
    const receivedAt = t.receivedDaysAgo !== undefined ? daysAgo(now, t.receivedDaysAgo) : null;
    const closedAt = t.closedDaysAgo !== undefined ? daysAgo(now, t.closedDaysAgo) : null;

    await prisma.stockTransfer.upsert({
      where: { id: t.id },
      update: {
        transferNo: t.transferNo,
        status: t.status,
        fromLocationId: central.id,
        toLocationId,
        remark: t.remark,
        shippedAt,
        shippedById: shippedAt ? 'seed-emp-00' : null,
        shippedByType: shippedAt ? 'EMPLOYEE' : null,
        receivedAt,
        receivedById: receivedAt ? null : null,
        receivedByType: receivedAt ? 'ADMIN' : null,
        closedAt,
        cancelledAt: null,
      },
      create: {
        id: t.id,
        transferNo: t.transferNo,
        status: t.status,
        fromLocationId: central.id,
        toLocationId,
        remark: t.remark,
        createdById: adminId,
        createdAt: daysAgo(now, t.createdDaysAgo),
        shippedAt,
        shippedById: shippedAt ? 'seed-emp-00' : null,
        shippedByType: shippedAt ? 'EMPLOYEE' : null,
        receivedAt,
        receivedById: null,
        receivedByType: receivedAt ? 'ADMIN' : null,
        closedAt,
      },
    });

    for (let i = 0; i < t.items.length; i++) {
      const item = t.items[i];
      const sku = skuId(item.styleNo, item.color, item.size);
      const skuCode = skuCodeOf(item.styleNo, item.color, item.size);
      const product = PRODUCTS.find((p) => p.styleNo === item.styleNo)!;
      const differenceQty = item.shippedQty - item.receivedQty;
      const itemId = `${t.id}-item-${i + 1}`;
      await prisma.stockTransferItem.upsert({
        where: { id: itemId },
        update: {
          transferId: t.id,
          skuId: sku,
          skuCode,
          productName: product.name,
          color: item.color,
          size: item.size,
          plannedQty: item.plannedQty,
          pickedQty: item.pickedQty,
          shippedQty: item.shippedQty,
          receivedQty: item.receivedQty,
          differenceQty,
          differenceReason: item.differenceReason ?? null,
          sort: i,
        },
        create: {
          id: itemId,
          transferId: t.id,
          skuId: sku,
          skuCode,
          productName: product.name,
          color: item.color,
          size: item.size,
          plannedQty: item.plannedQty,
          pickedQty: item.pickedQty,
          shippedQty: item.shippedQty,
          receivedQty: item.receivedQty,
          differenceQty,
          differenceReason: item.differenceReason ?? null,
          sort: i,
        },
      });

      if (shippedAt && item.shippedQty > 0) {
        await applySeedMovement({
          type: 'TRANSFER_OUT',
          locationId: central.id,
          skuId: sku,
          delta: -item.shippedQty,
          sourceType: 'TRANSFER',
          sourceId: t.id,
          sourceNo: t.transferNo,
          unitCostFen: product.costFen,
          operatorType: 'EMPLOYEE',
          operatorId: 'seed-emp-00',
          remark: `调拨发货 → ${STORES.find((s) => s.code === t.toStoreCode)?.name ?? t.toStoreCode}`,
          createdAt: daysAgo(now, t.shippedDaysAgo!, i),
        });
      }
      if (receivedAt && item.receivedQty > 0) {
        await applySeedMovement({
          type: 'TRANSFER_IN',
          locationId: toLocationId,
          skuId: sku,
          delta: item.receivedQty,
          sourceType: 'TRANSFER',
          sourceId: t.id,
          sourceNo: t.transferNo,
          unitCostFen: product.costFen,
          operatorType: 'ADMIN',
          operatorId: adminId,
          remark: differenceQty > 0 ? `门店收货（差异 ${differenceQty} 件）` : '门店收货',
          createdAt: daysAgo(now, t.receivedDaysAgo!, i),
        });
      }
    }
  }
  console.log(`✅ Seeded ${TRANSFERS.length} stock transfers`);

  // ── 9. 门店销售订单与业绩 ───────────────────────────────────
  const sortedOrders = [...ORDERS].sort((a, b) => a.daysAgo - b.daysAgo);
  for (const o of sortedOrders) {
    const storeId = storeByCode.get(o.storeCode)!;
    const createdAt = daysAgo(now, o.daysAgo, o.minutesOffset ?? 0);
    const items = o.items.map((it) => {
      const product = PRODUCTS.find((p) => p.styleNo === it.styleNo)!;
      const sku = skuId(it.styleNo, it.color, it.size);
      const code = skuCodeOf(it.styleNo, it.color, it.size);
      const unitPriceFen = product.priceFen;
      return {
        productId: product.id,
        skuId: sku,
        skuCode: code,
        color: it.color,
        size: it.size,
        quantity: it.quantity,
        unitPriceFen,
        totalAmountFen: unitPriceFen * it.quantity,
      };
    });
    const totalQuantity = items.reduce((s, it) => s + it.quantity, 0);
    const totalAmountFen = items.reduce((s, it) => s + it.totalAmountFen, 0);
    const isPaid = o.status === 'PAID' || o.status === 'COMPLETED';
    const isDelivered = o.status === 'COMPLETED';
    const paidAt = isPaid ? new Date(createdAt.getTime() + 3 * 60 * 1000) : null;
    const confirmedAt = isDelivered ? new Date(createdAt.getTime() + 25 * 60 * 1000) : null;
    const cancelledAt =
      o.status === 'CANCELLED' ? new Date(createdAt.getTime() + 10 * 60 * 1000) : null;

    await prisma.order.upsert({
      where: { id: o.id },
      update: {
        orderNo: o.orderNo,
        source: 'STORE',
        storeId,
        salesEmployeeId: o.employeeId,
        userId: o.userId ? userIds[o.userId] : null,
        contactId: o.contactId ?? null,
        productId: items[0].productId,
        quantity: totalQuantity,
        unitPriceFen: items[0].unitPriceFen,
        totalAmountFen,
        status: o.status,
        offlinePaymentMethod: o.offlinePaymentMethod ?? null,
        offlineReceivedAmountFen: isPaid ? totalAmountFen : null,
        paidAt,
        paidTransactionId: isPaid ? `OFFLINE:${o.offlinePaymentMethod ?? 'CASH'}:${o.id}` : null,
        confirmedAt,
        expireAt: o.status === 'PENDING' ? new Date(createdAt.getTime() + 30 * 60 * 1000) : null,
        createdAt,
        metadata: o.remark ? { posRemark: o.remark } : Prisma.JsonNull,
      },
      create: {
        id: o.id,
        orderNo: o.orderNo,
        source: 'STORE',
        storeId,
        salesEmployeeId: o.employeeId,
        userId: o.userId ? userIds[o.userId] : null,
        contactId: o.contactId ?? null,
        productId: items[0].productId,
        quantity: totalQuantity,
        unitPriceFen: items[0].unitPriceFen,
        totalAmountFen,
        status: o.status,
        offlinePaymentMethod: o.offlinePaymentMethod ?? null,
        offlineReceivedAmountFen: isPaid ? totalAmountFen : null,
        paidAt,
        paidTransactionId: isPaid ? `OFFLINE:${o.offlinePaymentMethod ?? 'CASH'}:${o.id}` : null,
        confirmedAt,
        expireAt: o.status === 'PENDING' ? new Date(createdAt.getTime() + 30 * 60 * 1000) : null,
        createdAt,
        metadata: o.remark ? { posRemark: o.remark } : undefined,
      },
    });

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const itemId = `${o.id}-item-${i + 1}`;
      const itemData = {
        orderId: o.id,
        productId: it.productId,
        skuId: it.skuId,
        skuCodeSnapshot: it.skuCode,
        skuColorSnapshot: it.color,
        skuSizeSnapshot: it.size,
        quantity: it.quantity,
        unitPriceFen: it.unitPriceFen,
        totalAmountFen: it.totalAmountFen,
        createdAt,
      };
      await prisma.orderItem.upsert({
        where: { id: itemId },
        update: itemData,
        create: { id: itemId, ...itemData },
      });

      await applySeedMovement({
        type: 'SALE',
        locationId: storeId,
        skuId: it.skuId,
        delta: -it.quantity,
        sourceType: 'ORDER',
        sourceId: o.id,
        sourceNo: o.orderNo,
        unitCostFen: PRODUCTS.find((p) => p.id === it.productId)?.costFen,
        operatorType: 'EMPLOYEE',
        operatorId: o.employeeId,
        remark: '门店开单占用',
        createdAt,
      });
      if (o.status === 'CANCELLED') {
        await applySeedMovement({
          type: 'SALE_RELEASE',
          locationId: storeId,
          skuId: it.skuId,
          delta: it.quantity,
          sourceType: 'ORDER',
          sourceId: o.id,
          sourceNo: o.orderNo,
          operatorType: 'EMPLOYEE',
          operatorId: o.employeeId,
          remark: '取消关单回补',
          createdAt: cancelledAt!,
        });
      }
    }
  }
  console.log(`✅ Seeded ${ORDERS.length} store orders`);

  // ── 10. 价签打印记录 ────────────────────────────────────────
  const printJobs = [
    {
      id: 'seed-print-01',
      styleNo: 'MS26AW001',
      color: '焦糖棕',
      size: 'M',
      quantity: 16,
      daysAgo: 137,
    },
    {
      id: 'seed-print-02',
      styleNo: 'MS26AW002',
      color: '燕麦白',
      size: 'M',
      quantity: 8,
      daysAgo: 137,
    },
    {
      id: 'seed-print-03',
      styleNo: 'MS26AW003',
      color: '雾霾蓝',
      size: 'M',
      quantity: 10,
      daysAgo: 133,
    },
  ];
  for (const pj of printJobs) {
    await prisma.printJob.upsert({
      where: { id: pj.id },
      update: {
        skuId: skuId(pj.styleNo, pj.color, pj.size),
        quantity: pj.quantity,
        template: '40x30',
        printer: '总仓标签机-01',
        operatorId: adminId,
        remark: '采购入库后打印价签',
        createdAt: daysAgo(now, pj.daysAgo),
      },
      create: {
        id: pj.id,
        skuId: skuId(pj.styleNo, pj.color, pj.size),
        quantity: pj.quantity,
        template: '40x30',
        printer: '总仓标签机-01',
        operatorId: adminId,
        remark: '采购入库后打印价签',
        createdAt: daysAgo(now, pj.daysAgo),
      },
    });
  }
  console.log(`✅ Seeded ${printJobs.length} print jobs`);

  // ── 11. 试穿反馈 ────────────────────────────────────────────
  const tryOns = [
    {
      id: 'seed-tryon-01',
      storeCode: 'S001',
      employeeId: 'seed-emp-01',
      userId: 'seed-user-03',
      orderId: 'seed-order-03',
      styleNo: 'MS26AW001',
      color: '焦糖棕',
      size: 'M',
      fit: 'EXACT' as const,
      note: '腰线正好，显瘦，当天成交',
      daysAgo: 75,
    },
    {
      id: 'seed-tryon-02',
      storeCode: 'S001',
      employeeId: 'seed-emp-02',
      userId: 'seed-user-04',
      styleNo: 'MS26AW004',
      color: '黑色',
      size: 'M',
      fit: 'TOO_LARGE' as const,
      note: '裤长偏长，建议改短或选 S 码',
      daysAgo: 51,
    },
    {
      id: 'seed-tryon-03',
      storeCode: 'S002',
      employeeId: 'seed-emp-03',
      contactId: 'seed-contact-01',
      styleNo: 'MS26AW002',
      color: '藏青',
      size: 'M',
      fit: 'TOO_SMALL' as const,
      note: '肩宽偏紧，大一码更合适',
      daysAgo: 58,
    },
    {
      id: 'seed-tryon-04',
      storeCode: 'S001',
      employeeId: 'seed-emp-02',
      customerName: '散客小林',
      styleNo: 'MS26AW006',
      color: '焦糖棕',
      size: 'M',
      fit: 'EXACT' as const,
      note: '试穿后未买，留档后续跟进',
      daysAgo: 9,
    },
    {
      id: 'seed-tryon-05',
      storeCode: 'S006',
      employeeId: 'seed-emp-08',
      contactId: 'seed-contact-02',
      orderId: 'seed-order-08',
      styleNo: 'MS26AW001',
      color: '奶油杏',
      size: 'M',
      fit: 'EXACT' as const,
      note: '很满意，当场成交',
      daysAgo: 26,
    },
    {
      id: 'seed-tryon-06',
      storeCode: 'S001',
      employeeId: 'seed-emp-01',
      userId: 'seed-user-01',
      styleNo: 'MS26AW003',
      color: '雾霾蓝',
      size: 'M',
      fit: 'EXACT' as const,
      note: '手感软糯，考虑再入一件酒红',
      daysAgo: 6,
    },
  ];
  for (const t of tryOns) {
    const product = PRODUCTS.find((p) => p.styleNo === t.styleNo)!;
    await prisma.tryOnFeedback.upsert({
      where: { id: t.id },
      update: {
        storeId: storeByCode.get(t.storeCode)!,
        employeeId: t.employeeId,
        userId: t.userId ? userIds[t.userId] : null,
        contactId: t.contactId ?? null,
        customerName: t.customerName ?? null,
        orderId: t.orderId ?? null,
        productId: product.id,
        skuId: skuId(t.styleNo, t.color, t.size),
        skuCode: skuCodeOf(t.styleNo, t.color, t.size),
        productName: product.name,
        color: t.color,
        size: t.size,
        fit: t.fit,
        note: t.note,
        createdAt: daysAgo(now, t.daysAgo),
      },
      create: {
        id: t.id,
        storeId: storeByCode.get(t.storeCode)!,
        employeeId: t.employeeId,
        userId: t.userId ? userIds[t.userId] : null,
        contactId: t.contactId ?? null,
        customerName: t.customerName ?? null,
        orderId: t.orderId ?? null,
        productId: product.id,
        skuId: skuId(t.styleNo, t.color, t.size),
        skuCode: skuCodeOf(t.styleNo, t.color, t.size),
        productName: product.name,
        color: t.color,
        size: t.size,
        fit: t.fit,
        note: t.note,
        createdAt: daysAgo(now, t.daysAgo),
      },
    });
  }
  console.log(`✅ Seeded ${tryOns.length} try-on feedbacks`);

  // ── 12. 回访任务（交付后 3 天）──────────────────────────────
  const followUps = [
    { id: 'seed-followup-01', orderId: 'seed-order-01', status: 'DONE', doneDaysAgo: 111 },
    { id: 'seed-followup-02', orderId: 'seed-order-02', status: 'DONE', doneDaysAgo: 101 },
    { id: 'seed-followup-03', orderId: 'seed-order-05', status: 'DONE', doneDaysAgo: 46 },
    { id: 'seed-followup-04', orderId: 'seed-order-07', status: 'DONE', doneDaysAgo: 26 },
    { id: 'seed-followup-05', orderId: 'seed-order-08', status: 'DONE', doneDaysAgo: 22 },
    { id: 'seed-followup-06', orderId: 'seed-order-11', status: 'DONE', doneDaysAgo: 8 },
    { id: 'seed-followup-07', orderId: 'seed-order-12', status: 'DISMISSED', doneDaysAgo: 5 },
    { id: 'seed-followup-08', orderId: 'seed-order-13', status: 'PENDING' },
    { id: 'seed-followup-09', orderId: 'seed-order-14', status: 'PENDING' },
    { id: 'seed-followup-10', orderId: 'seed-order-16', status: 'PENDING' },
  ] as const;
  for (const f of followUps) {
    const order = ORDERS.find((o) => o.id === f.orderId)!;
    const product = PRODUCTS.find((p) => p.styleNo === order.items[0].styleNo)!;
    const deliveredAt = daysAgo(now, order.daysAgo, (order.minutesOffset ?? 0) - 25);
    const dueAt = new Date(deliveredAt.getTime() + 3 * DAY_MS);
    const status = f.status;
    const doneAt =
      'doneDaysAgo' in f && f.doneDaysAgo !== undefined ? daysAgo(now, f.doneDaysAgo) : null;
    const orderTotal = order.items.reduce(
      (s, it) => s + PRODUCTS.find((p) => p.styleNo === it.styleNo)!.priceFen * it.quantity,
      0,
    );
    const payload = {
      orderId: order.id,
      orderNo: order.orderNo,
      productName: product.name,
      totalAmountFen: orderTotal,
      deliveredAt: deliveredAt.toISOString(),
      delayMinutes: 3 * 24 * 60,
    } as Prisma.InputJsonValue;
    const data = {
      orderId: order.id,
      orderNo: order.orderNo,
      userId: order.userId ? userIds[order.userId] : null,
      contactId: order.contactId ?? null,
      assigneeId: order.employeeId,
      storeId: storeByCode.get(order.storeCode)!,
      taskType: 'WEAR_FOLLOW_UP' as const,
      status,
      title: `「${product.name}」已交付，请回访穿着是否合适`,
      payload,
      dueAt,
      doneAt,
      handledBy:
        status === 'PENDING'
          ? null
          : status === 'DONE'
            ? `employee:${order.employeeId}`
            : `employee:${order.employeeId}`,
    };
    await prisma.retailFollowUpTask.upsert({
      where: { id: f.id },
      update: data,
      create: { id: f.id, ...data },
    });
  }
  console.log(`✅ Seeded ${followUps.length} follow-up tasks`);

  // ── 13. 缺货登记 ──────────────────────────────────────────
  const stockInterests = [
    {
      id: 'seed-interest-01',
      storeCode: 'S001',
      styleNo: 'MS26AW002',
      color: '藏青',
      size: 'M',
      userId: 'seed-user-04',
      customerName: '苏晴',
      phone: '13800010004',
      note: '想要藏青色 M 码，到货请通知',
      source: 'TRYON' as const,
      status: 'PENDING' as const,
      createdById: 'seed-emp-02',
      daysAgo: 6,
    },
    {
      id: 'seed-interest-02',
      storeCode: 'S002',
      styleNo: 'MS26AW001',
      color: '焦糖棕',
      size: 'L',
      contactId: 'seed-contact-01',
      customerName: '顾念',
      phone: '13900020001',
      note: 'L 码到店帮我留一件',
      source: 'STAFF' as const,
      status: 'PENDING' as const,
      createdById: 'seed-emp-03',
      daysAgo: 4,
    },
    {
      id: 'seed-interest-03',
      storeCode: 'S001',
      styleNo: 'MS26AW002',
      color: '燕麦白',
      size: 'L',
      userId: 'seed-user-03',
      customerName: '林悦',
      phone: '13800010003',
      note: '燕麦白 L 码到货联系',
      source: 'STAFF' as const,
      status: 'NOTIFIED' as const,
      notifiedDaysAgo: 3,
      createdById: 'seed-emp-01',
      daysAgo: 10,
    },
    {
      id: 'seed-interest-04',
      storeCode: 'S006',
      styleNo: 'MS26AW004',
      color: '黑色',
      size: 'M',
      customerName: '临时顾客',
      note: '顾客已改选其他款，取消登记',
      source: 'STAFF' as const,
      status: 'CANCELLED' as const,
      createdById: 'seed-emp-08',
      daysAgo: 12,
    },
  ];
  for (const si of stockInterests) {
    const product = PRODUCTS.find((p) => p.styleNo === si.styleNo)!;
    const notifiedAt =
      si.status === 'NOTIFIED' && 'notifiedDaysAgo' in si && si.notifiedDaysAgo !== undefined
        ? daysAgo(now, si.notifiedDaysAgo)
        : null;
    const data = {
      storeId: storeByCode.get(si.storeCode)!,
      skuId: skuId(si.styleNo, si.color, si.size),
      skuCode: skuCodeOf(si.styleNo, si.color, si.size),
      productName: product.name,
      color: si.color,
      size: si.size,
      userId: si.userId ? userIds[si.userId] : null,
      contactId: si.contactId ?? null,
      customerName: si.customerName ?? null,
      phone: si.phone ?? null,
      note: si.note,
      source: si.source,
      status: si.status,
      createdById: si.createdById,
      createdByType: 'EMPLOYEE',
      notifiedAt,
      createdAt: daysAgo(now, si.daysAgo),
    };
    await prisma.stockInterest.upsert({
      where: { id: si.id },
      update: data,
      create: { id: si.id, ...data },
    });
  }
  console.log(`✅ Seeded ${stockInterests.length} stock interests`);

  // ── 14. 换季经营草稿（RetailCampaign）与复购触达任务 ───────
  const campaign = {
    id: 'seed-campaign-01',
    name: '秋冬换季·针织专场',
    season: '2026秋冬',
    category: '针织衫',
    size: 'M',
    messageTemplate:
      '{{customerName}}，换季新品已到店，{{season}}新款有空来看看，需要帮您留码随时说。',
    targetCount: 3,
  };
  await prisma.retailCampaign.upsert({
    where: { id: campaign.id },
    update: {
      name: campaign.name,
      type: 'SEASON',
      season: campaign.season,
      category: campaign.category,
      size: campaign.size,
      messageTemplate: campaign.messageTemplate,
      targetCount: campaign.targetCount,
      createdById: adminId,
    },
    create: {
      id: campaign.id,
      name: campaign.name,
      type: 'SEASON',
      season: campaign.season,
      category: campaign.category,
      size: campaign.size,
      messageTemplate: campaign.messageTemplate,
      targetCount: campaign.targetCount,
      createdById: adminId,
      createdAt: daysAgo(now, 15),
    },
  });

  const product03 = PRODUCTS.find((p) => p.styleNo === 'MS26AW002')!;
  const product05 = PRODUCTS.find((p) => p.styleNo === 'MS26SS005')!;
  const product06 = PRODUCTS.find((p) => p.styleNo === 'MS26AW003')!;

  const outreachTasks = [
    {
      id: 'seed-outreach-01',
      taskType: 'ARRIVAL_NOTICE' as const,
      status: 'PENDING' as const,
      dedupeKey: 'ARRIVAL:seed-interest-03',
      title: '到货通知：双面呢中长款大衣 燕麦白/L',
      draftMessage:
        '林悦，您登记的「双面呢中长款大衣」燕麦白/L 已在MYSELF·滨江店到货，方便时可以来试穿，或回复我为您留货。',
      userId: userIds['seed-user-03'],
      customerName: '林悦',
      phone: '13800010003',
      assigneeId: 'seed-emp-01',
      storeCode: 'S001',
      productId: product03.id,
      styleNo: 'MS26AW002',
      color: '燕麦白',
      size: 'L',
      stockInterestId: 'seed-interest-03',
      dueDaysAgo: 1,
      daysAgo: 3,
    },
    {
      id: 'seed-outreach-02',
      taskType: 'NEW_ARRIVAL' as const,
      status: 'DONE' as const,
      dedupeKey: `NEW_ARRIVAL:${product05.id}:${userIds['seed-user-04']}`,
      title: '新品推荐：重磅真丝缎面衬衫',
      draftMessage:
        '苏晴，新款「重磅真丝缎面衬衫」到店了，有您的 M 码，售价 ¥429，有兴趣可以来看看。',
      sentMessage: '苏晴，新款重磅真丝缎面衬衫到店了，奶油杏 M 码给您留着，有空来试试～',
      userId: userIds['seed-user-04'],
      customerName: '苏晴',
      phone: '13800010004',
      assigneeId: 'seed-emp-01',
      storeCode: 'S001',
      productId: product05.id,
      styleNo: 'MS26SS005',
      color: '奶油杏',
      size: 'M',
      doneDaysAgo: 25,
      dueDaysAgo: 25,
      daysAgo: 28,
    },
    {
      id: 'seed-outreach-03',
      taskType: 'NEW_ARRIVAL' as const,
      status: 'PENDING' as const,
      dedupeKey: `NEW_ARRIVAL:${product06.id}:${userIds['seed-user-02']}`,
      title: '新品推荐：软糯羊绒混纺针织衫',
      draftMessage:
        '测试用户2，新款「软糯羊绒混纺针织衫」到店了，有您的 M 码，售价 ¥359，有兴趣可以来看看。',
      userId: userIds['seed-user-02'],
      customerName: '测试用户2',
      assigneeId: 'seed-emp-04',
      storeCode: 'S002',
      productId: product06.id,
      styleNo: 'MS26AW003',
      color: '酒红',
      size: 'M',
      dueDaysAgo: 5,
      daysAgo: 5,
    },
    {
      id: 'seed-outreach-04',
      taskType: 'SEASON_CAMPAIGN' as const,
      status: 'PENDING' as const,
      dedupeKey: `SEASON:${campaign.id}:${userIds['seed-user-02']}`,
      title: '换季经营：秋冬换季·针织专场',
      draftMessage: '测试用户2，换季新品已到店，2026秋冬新款有空来看看，需要帮您留码随时说。',
      userId: userIds['seed-user-02'],
      customerName: '测试用户2',
      assigneeId: 'seed-emp-04',
      storeCode: 'S002',
      campaignId: campaign.id,
      dueDaysAgo: 3,
      daysAgo: 15,
    },
    {
      id: 'seed-outreach-05',
      taskType: 'SEASON_CAMPAIGN' as const,
      status: 'DONE' as const,
      dedupeKey: `SEASON:${campaign.id}:${userIds['seed-user-04']}`,
      title: '换季经营：秋冬换季·针织专场',
      draftMessage: '苏晴，换季新品已到店，2026秋冬新款有空来看看，需要帮您留码随时说。',
      sentMessage: '苏晴，秋冬针织新款到了，M 码帮您留了几件，有空来店里看看～',
      userId: userIds['seed-user-04'],
      customerName: '苏晴',
      phone: '13800010004',
      assigneeId: 'seed-emp-01',
      storeCode: 'S001',
      campaignId: campaign.id,
      doneDaysAgo: 9,
      dueDaysAgo: 12,
      daysAgo: 15,
    },
    {
      id: 'seed-outreach-06',
      taskType: 'RECALL' as const,
      status: 'PENDING' as const,
      dedupeKey: `RECALL:${userIds['seed-user-07']}:seed-order-21`,
      title: '沉默召回：沈迟',
      draftMessage:
        '沈迟，您上次买的「高腰垂感西装阔腿裤」穿着还合适吗？最近店里到了些适合当季的新款，有空可以来看看；不打扰您，需要的话随时找我。',
      userId: userIds['seed-user-07'],
      customerName: '沈迟',
      phone: '13800010007',
      assigneeId: 'seed-emp-03',
      storeCode: 'S002',
      dueDaysAgo: 2,
      daysAgo: 2,
    },
  ];

  for (const t of outreachTasks) {
    const sku = t.styleNo ? skuId(t.styleNo, t.color ?? 'M', t.size ?? 'M') : null;
    const skuCode = t.styleNo ? skuCodeOf(t.styleNo, t.color ?? 'M', t.size ?? 'M') : null;
    const doneAt =
      t.status === 'DONE' && 'doneDaysAgo' in t && t.doneDaysAgo
        ? daysAgo(now, t.doneDaysAgo)
        : null;
    const data = {
      taskType: t.taskType,
      status: t.status,
      dedupeKey: t.dedupeKey,
      title: t.title,
      draftMessage: t.draftMessage,
      sentMessage: 'sentMessage' in t ? (t.sentMessage ?? null) : null,
      payload: {
        ...(t.campaignId ? { campaignId: t.campaignId, campaignName: campaign.name } : {}),
        ...(t.stockInterestId ? { stockInterestId: t.stockInterestId } : {}),
        ...(t.color ? { color: t.color } : {}),
        ...(t.size ? { size: t.size } : {}),
      } as Prisma.InputJsonValue,
      userId: t.userId ?? null,
      contactId: null,
      customerName: t.customerName ?? null,
      phone: t.phone ?? null,
      assigneeId: t.assigneeId,
      storeId: storeByCode.get(t.storeCode)!,
      productId: t.productId ?? null,
      skuId: sku,
      skuCode,
      campaignId: t.campaignId ?? null,
      stockInterestId: t.stockInterestId ?? null,
      dueAt: daysAgo(now, t.dueDaysAgo),
      doneAt,
      handledBy: doneAt ? `employee:${t.assigneeId}` : null,
      createdAt: daysAgo(now, t.daysAgo),
    };
    await prisma.retailOutreachTask.upsert({
      where: { id: t.id },
      update: data,
      create: { id: t.id, ...data },
    });
  }
  console.log(`✅ Seeded 1 season campaign and ${outreachTasks.length} outreach tasks`);

  console.log('');
  console.log('零售演示数据已就绪：');
  console.log(
    '  门店：7 家（滨江 / 湖滨银泰 / 城西银泰 / 万象城 / 来福士 / 龙湖天街 / 远洋乐堤港）+ 总仓',
  );
  console.log('  员工端已绑定 devOpenid：linxiao（滨江店长 林晓）/ warehouse（总仓 王建国）');
  console.log('  员工端邀请码（未绑定员工）：MYSELF02–MYSELF10（30 天有效）');
  console.log('  商品：8 款（6 款已上架 + 1 款待定价 + 1 款已定价待上架）');
}
