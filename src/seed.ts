import { ObjectId } from "mongodb";
import { connectDB, getCollections } from "./config/db.js";
import { env } from "./config/env.js";
import { getAuth } from "./modules/auth/auth.config.js";

async function ensureSeedUser(params: {
  name: string;
  email: string;
  password: string;
  role: "admin" | "seller" | "buyer";
  image: string;
  bio: string;
  verifiedSeller?: boolean;
}) {
  const { user } = getCollections();
  const existing = await user.findOne({ email: params.email });

  let userId: string;
  if (existing) {
    userId = String(existing.id ?? existing._id);
  } else {
    const auth = getAuth();
    const created = await auth.api.signUpEmail({
      body: {
        name: params.name,
        email: params.email,
        password: params.password,
        image: params.image,
      },
    });
    userId = String(created.user.id);
  }

  await user.updateOne(
    { email: params.email },
    {
      $set: {
        id: userId,
        role: params.role,
        status: "active",
        bio: params.bio,
        wishlist: [],
        ...(params.role === "seller"
          ? {
              sellerApplication: {
                storeName: `${params.name} Studio`,
                storeDescription: params.bio,
                status: "approved",
                submittedAt: new Date(),
                reviewedAt: new Date(),
              },
              ...(params.verifiedSeller
                ? {
                    sellerVerification: {
                      portfolioProof: "https://github.com/pixelmart-studio",
                      status: "approved",
                      submittedAt: new Date(),
                      reviewedAt: new Date(),
                    },
                  }
                : {}),
            }
          : {}),
        updatedAt: new Date(),
      },
    },
  );

  return userId;
}

async function seed() {
  if (!env.MONGODB_URI) {
    throw new Error("MONGODB_URI must be set in .env before running seed.");
  }

  await connectDB();
  const { categories, products, orders, payments, reviews } = getCollections();

  // 1. Categories
  const categoryList = [
    { name: "Website Templates", slug: "website-templates", description: "Next.js & React site starters" },
    { name: "UI Kits", slug: "ui-kits", description: "Figma & Tailwind design systems" },
    { name: "Source Code", slug: "source-code", description: "Production APIs & SaaS boilerplates" },
    { name: "Graphics", slug: "graphics", description: "Vector packs, icons & illustrations" },
    { name: "E-Books", slug: "e-books", description: "Engineering & design handbooks" },
    { name: "Presentations", slug: "presentations", description: "Pitch decks & Keynote kits" },
  ];

  for (const cat of categoryList) {
    await categories.updateOne(
      { slug: cat.slug },
      {
        $setOnInsert: {
          ...cat,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { upsert: true },
    );
  }

  // 2. Users (Admin, 2 Sellers, 2 Buyers)
  await ensureSeedUser({
    name: "PixelMart Admin",
    email: "admin@pixelmart.studio",
    password: "Admin123!",
    role: "admin",
    image: "https://ui-avatars.com/api/?name=Admin&background=111315&color=FAF9F6",
    bio: "Platform administrator.",
  });

  const seller1Id = await ensureSeedUser({
    name: "Northstar Foundry",
    email: "seller1@pixelmart.studio",
    password: "Seller123!",
    role: "seller",
    image: "https://ui-avatars.com/api/?name=Northstar&background=E04F26&color=FFFFFF",
    bio: "Design systems and Next.js SaaS templates.",
    verifiedSeller: true,
  });

  const seller2Id = await ensureSeedUser({
    name: "Atelier Vector",
    email: "seller2@pixelmart.studio",
    password: "Seller123!",
    role: "seller",
    image: "https://ui-avatars.com/api/?name=Atelier&background=0F8A5F&color=FFFFFF",
    bio: "Editorial illustrations, pitch decks, and UI graphics.",
  });

  const buyer1Id = await ensureSeedUser({
    name: "Amina Rahman",
    email: "buyer1@pixelmart.studio",
    password: "Buyer123!",
    role: "buyer",
    image: "https://ui-avatars.com/api/?name=Amina&background=111315&color=FAF9F6",
    bio: "Frontend engineer collecting UI kits.",
  });

  const buyer2Id = await ensureSeedUser({
    name: "Tariq Hasan",
    email: "buyer2@pixelmart.studio",
    password: "Buyer123!",
    role: "buyer",
    image: "https://ui-avatars.com/api/?name=Tariq&background=111315&color=FAF9F6",
    bio: "Product designer.",
  });

  await ensureSeedUser({
    name: "Nadia Karim",
    email: "admin2@pixelmart.studio",
    password: "Admin123!",
    role: "admin",
    image: "https://ui-avatars.com/api/?name=Nadia&background=111315&color=FAF9F6",
    bio: "Marketplace operations admin.",
  });

  const seller3Id = await ensureSeedUser({
    name: "Kinetix Labs",
    email: "seller3@pixelmart.studio",
    password: "Seller123!",
    role: "seller",
    image: "https://ui-avatars.com/api/?name=Kinetix&background=2563EB&color=FFFFFF",
    bio: "Interactive motion kits, Framer templates, and Next.js storefronts.",
    verifiedSeller: true,
  });

  const seller4Id = await ensureSeedUser({
    name: "Monolith Press",
    email: "seller4@pixelmart.studio",
    password: "Seller123!",
    role: "seller",
    image: "https://ui-avatars.com/api/?name=Monolith&background=7C3AED&color=FFFFFF",
    bio: "Technical e-books, architecture guides, and developer playbooks.",
  });

  await ensureSeedUser({
    name: "Rafi Ahmed",
    email: "buyer3@pixelmart.studio",
    password: "Buyer123!",
    role: "buyer",
    image: "https://ui-avatars.com/api/?name=Rafi&background=111315&color=FAF9F6",
    bio: "Full-stack indie hacker.",
  });

  await ensureSeedUser({
    name: "Maya Lin",
    email: "buyer4@pixelmart.studio",
    password: "Buyer123!",
    role: "buyer",
    image: "https://ui-avatars.com/api/?name=Maya&background=111315&color=FAF9F6",
    bio: "Product manager & startup founder.",
  });

  await ensureSeedUser({
    name: "Omar Faruk",
    email: "buyer5@pixelmart.studio",
    password: "Buyer123!",
    role: "buyer",
    image: "https://ui-avatars.com/api/?name=Omar&background=111315&color=FAF9F6",
    bio: "Creative director & UI collector.",
  });

  // 3. Products (6 approved, 1 pending, 1 rejected)
  const existingProductsCount = await products.countDocuments({});
  if (existingProductsCount === 0) {
    const now = new Date();
    const seedProducts = [
      {
        name: "Foundry Next.js 16 SaaS Starter",
        category: "Website Templates",
        shortDescription: "Full-stack Next.js App Router SaaS starter with auth, billing & dashboard.",
        description: "Full-stack Next.js App Router SaaS starter with auth, billing & dashboard.",
        fullDescription:
          "Includes TypeScript, Tailwind CSS, modular API routes, dark/light tokens, and production deployment scripts.",
        thumbnail: "https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=900&q=80",
        previewImages: ["https://images.unsplash.com/photo-1461749280684-dccba630e2f6?w=900&q=80"],
        price: 59,
        discountPrice: 44,
        tags: ["nextjs", "saas", "typescript", "tailwind"],
        fileType: "ZIP",
        fileSize: "18.4 MB",
        storageKey: "demo-foundry-saas.zip",
        sellerId: seller1Id,
        sellerName: "Northstar Foundry",
        status: "approved",
        rejectionReason: null,
        totalSales: 42,
        averageRating: 4.9,
        reviewCount: 2,
        isFeatured: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        name: "Studio Editorial Figma UI Kit",
        category: "UI Kits",
        shortDescription: "140+ responsive auto-layout components for editorial and fintech web apps.",
        description: "140+ responsive auto-layout components for editorial and fintech web apps.",
        fullDescription:
          "Built with Figma variables, typography scales, accessible contrast tokens, and ready-to-export icons.",
        thumbnail: "https://images.unsplash.com/photo-1561070791-2526d30994b5?w=900&q=80",
        previewImages: [],
        price: 39,
        discountPrice: null,
        tags: ["figma", "ui-kit", "design-system"],
        fileType: "FIG",
        fileSize: "34.0 MB",
        storageKey: "demo-editorial-uikit.fig",
        sellerId: seller1Id,
        sellerName: "Northstar Foundry",
        status: "approved",
        rejectionReason: null,
        totalSales: 31,
        averageRating: 4.8,
        reviewCount: 1,
        isFeatured: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        name: "Express + MongoDB Clean Architecture API",
        category: "Source Code",
        shortDescription: "Modular TypeScript Express 5 REST API boilerplate with Zod & JWT.",
        description: "Modular TypeScript Express 5 REST API boilerplate with Zod & JWT.",
        fullDescription:
          "Production-ready backend starter featuring MongoDB indexes, rate limiting, and unit tests.",
        thumbnail: "https://images.unsplash.com/photo-1518770660439-4636190af475?w=900&q=80",
        previewImages: [],
        price: 49,
        discountPrice: 35,
        tags: ["express", "mongodb", "api", "nodejs"],
        fileType: "ZIP",
        fileSize: "6.2 MB",
        storageKey: "demo-express-api.zip",
        sellerId: seller1Id,
        sellerName: "Northstar Foundry",
        status: "approved",
        rejectionReason: null,
        totalSales: 28,
        averageRating: 5.0,
        reviewCount: 1,
        isFeatured: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        name: "Minimalist Geometric Vector Pack",
        category: "Graphics",
        shortDescription: "200+ crisp SVG illustrations and geometric brand marks for landing pages.",
        description: "200+ crisp SVG illustrations and geometric brand marks for landing pages.",
        fullDescription:
          "Editable SVG and AI files organized by theme: SaaS, commerce, analytics, and onboarding.",
        thumbnail: "https://images.unsplash.com/photo-1558655146-d09347e92766?w=900&q=80",
        previewImages: [],
        price: 29,
        discountPrice: null,
        tags: ["svg", "vectors", "illustrations"],
        fileType: "ZIP",
        fileSize: "22.5 MB",
        storageKey: "demo-vector-pack.zip",
        sellerId: seller2Id,
        sellerName: "Atelier Vector",
        status: "approved",
        rejectionReason: null,
        totalSales: 19,
        averageRating: 4.5,
        reviewCount: 1,
        isFeatured: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        name: "Series-A Investor Pitch Deck",
        category: "Presentations",
        shortDescription: "45 clean slide layouts for startup fundraising in Keynote and PowerPoint.",
        description: "45 clean slide layouts for startup fundraising in Keynote and PowerPoint.",
        fullDescription:
          "Includes financial tables, market sizing charts, roadmap timelines, and team bio slides.",
        thumbnail: "https://images.unsplash.com/photo-1542744173-8e7e53415bb0?w=900&q=80",
        previewImages: [],
        price: 24,
        discountPrice: 19,
        tags: ["pitch-deck", "pptx", "startup"],
        fileType: "PPTX",
        fileSize: "14.1 MB",
        storageKey: "demo-pitch-deck.pptx",
        sellerId: seller2Id,
        sellerName: "Atelier Vector",
        status: "approved",
        rejectionReason: null,
        totalSales: 15,
        averageRating: 4.7,
        reviewCount: 0,
        isFeatured: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        name: "Full-Stack TypeScript Patterns E-Book",
        category: "E-Books",
        shortDescription: "180-page practical guide to type-safe APIs, MongoDB pipelines, and Next.js.",
        description: "180-page practical guide to type-safe APIs, MongoDB pipelines, and Next.js.",
        fullDescription:
          "Covers schema validation, aggregation optimization, and secure authentication patterns.",
        thumbnail: "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=900&q=80",
        previewImages: [],
        price: 18,
        discountPrice: null,
        tags: ["ebook", "typescript", "pdf"],
        fileType: "PDF",
        fileSize: "9.8 MB",
        storageKey: "demo-ts-ebook.pdf",
        sellerId: seller2Id,
        sellerName: "Atelier Vector",
        status: "approved",
        rejectionReason: null,
        totalSales: 23,
        averageRating: 4.9,
        reviewCount: 0,
        isFeatured: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        name: "Pending Review Dashboard Kit",
        category: "UI Kits",
        shortDescription: "Analytics dashboard template awaiting Admin review.",
        description: "Analytics dashboard template awaiting Admin review.",
        fullDescription: "Submitted for moderation queue testing.",
        thumbnail: "https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=900&q=80",
        previewImages: [],
        price: 32,
        discountPrice: null,
        tags: ["dashboard", "pending"],
        fileType: "FIG",
        fileSize: "12.0 MB",
        storageKey: "demo-pending.fig",
        sellerId: seller1Id,
        sellerName: "Northstar Foundry",
        status: "pending",
        rejectionReason: null,
        totalSales: 0,
        averageRating: 0,
        reviewCount: 0,
        isFeatured: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        name: "Rejected Draft Asset",
        category: "Graphics",
        shortDescription: "Sample rejected asset demonstrating Admin rejection reason display.",
        description: "Sample rejected asset demonstrating Admin rejection reason display.",
        fullDescription: "Rejected sample for seller dashboard testing.",
        thumbnail: "https://images.unsplash.com/photo-1507238691740-187a5b1d37b8?w=900&q=80",
        previewImages: [],
        price: 15,
        discountPrice: null,
        tags: ["draft"],
        fileType: "ZIP",
        fileSize: "4.0 MB",
        storageKey: "demo-rejected.zip",
        sellerId: seller2Id,
        sellerName: "Atelier Vector",
        status: "rejected",
        rejectionReason: "Please include high-resolution preview screenshots before resubmitting.",
        totalSales: 0,
        averageRating: 0,
        reviewCount: 0,
        isFeatured: false,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const inserted = await products.insertMany(seedProducts);
    const p1Id = inserted.insertedIds[0];
    const p2Id = inserted.insertedIds[1];
    const p3Id = inserted.insertedIds[2];
    const p4Id = inserted.insertedIds[3];

    // 4. Sample Paid Orders & Payments
    const order1Id = new ObjectId();
    const order2Id = new ObjectId();

    await orders.insertMany([
      {
        _id: order1Id,
        buyerId: buyer1Id,
        buyerName: "Amina Rahman",
        buyerEmail: "buyer1@pixelmart.studio",
        items: [
          {
            productId: String(p1Id),
            productName: "Foundry Next.js 16 SaaS Starter",
            thumbnail: seedProducts[0].thumbnail,
            sellerId: seller1Id,
            sellerName: "Northstar Foundry",
            fileType: "ZIP",
            fileSize: "18.4 MB",
            regularPrice: 59,
            unitPrice: 44,
            commission: 4.4,
            netEarnings: 39.6,
          },
          {
            productId: String(p2Id),
            productName: "Studio Editorial Figma UI Kit",
            thumbnail: seedProducts[1].thumbnail,
            sellerId: seller1Id,
            sellerName: "Northstar Foundry",
            fileType: "FIG",
            fileSize: "34.0 MB",
            regularPrice: 39,
            unitPrice: 39,
            commission: 3.9,
            netEarnings: 35.1,
          },
        ],
        subtotal: 98,
        discountTotal: 15,
        totalAmount: 83,
        paymentStatus: "paid",
        status: "completed",
        gateway: "stripe",
        transactionId: "pi_seed_pixelmart_001",
        paidAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: order2Id,
        buyerId: buyer2Id,
        buyerName: "Tariq Hasan",
        buyerEmail: "buyer2@pixelmart.studio",
        items: [
          {
            productId: String(p3Id),
            productName: "Express + MongoDB Clean Architecture API",
            thumbnail: seedProducts[2].thumbnail,
            sellerId: seller1Id,
            sellerName: "Northstar Foundry",
            fileType: "ZIP",
            fileSize: "6.2 MB",
            regularPrice: 49,
            unitPrice: 35,
            commission: 3.5,
            netEarnings: 31.5,
          },
          {
            productId: String(p4Id),
            productName: "Minimalist Geometric Vector Pack",
            thumbnail: seedProducts[3].thumbnail,
            sellerId: seller2Id,
            sellerName: "Atelier Vector",
            fileType: "ZIP",
            fileSize: "22.5 MB",
            regularPrice: 29,
            unitPrice: 29,
            commission: 2.9,
            netEarnings: 26.1,
          },
        ],
        subtotal: 78,
        discountTotal: 14,
        totalAmount: 64,
        paymentStatus: "paid",
        status: "completed",
        gateway: "stripe",
        transactionId: "pi_seed_pixelmart_002",
        paidAt: now,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await payments.insertMany([
      {
        transactionId: "pi_seed_pixelmart_001",
        orderId: order1Id,
        buyerId: buyer1Id,
        buyerEmail: "buyer1@pixelmart.studio",
        gateway: "stripe",
        amount: 83,
        currency: "USD",
        status: "paid",
        validatedAt: now,
        createdAt: now,
      },
      {
        transactionId: "pi_seed_pixelmart_002",
        orderId: order2Id,
        buyerId: buyer2Id,
        buyerEmail: "buyer2@pixelmart.studio",
        gateway: "stripe",
        amount: 64,
        currency: "USD",
        status: "paid",
        validatedAt: now,
        createdAt: now,
      },
    ]);

    // 5. Verified Reviews (5 reviews for Home page Customer Reviews section)
    await reviews.insertMany([
      {
        productId: p1Id,
        buyerId: buyer1Id,
        buyerName: "Amina Rahman",
        rating: 5,
        comment: "Clean TypeScript structure and saved our team two weeks of setup.",
        createdAt: now,
        updatedAt: now,
      },
      {
        productId: p2Id,
        buyerId: buyer1Id,
        buyerName: "Amina Rahman",
        rating: 5,
        comment: "Figma variables and spacing tokens are super thoughtfully organized.",
        createdAt: now,
        updatedAt: now,
      },
      {
        productId: p3Id,
        buyerId: buyer2Id,
        buyerName: "Tariq Hasan",
        rating: 5,
        comment: "Modular Express layout with solid Zod validation out of the box.",
        createdAt: now,
        updatedAt: now,
      },
      {
        productId: p4Id,
        buyerId: buyer2Id,
        buyerName: "Tariq Hasan",
        rating: 4,
        comment: "Crisp SVG vectors that dropped straight into our landing page.",
        createdAt: now,
        updatedAt: now,
      },
    ]);
  }

  // 4. Expand approved catalog to 100 products for multi-page (20/page) pagination testing
  const approvedCount = await products.countDocuments({ status: "approved" });
  if (approvedCount < 100) {
    const needed = 100 - approvedCount;
    const sellersPool = [
      { id: seller1Id, name: "Northstar Foundry" },
      { id: seller2Id, name: "Atelier Vector" },
      { id: seller3Id, name: "Kinetix Labs" },
      { id: seller4Id, name: "Monolith Press" },
    ];
    const templates = [
      {
        category: "Website Templates",
        fileType: "ZIP",
        fileSize: "18 MB",
        thumb: "https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&w=900&q=80",
        tags: ["nextjs", "tailwind", "template", "saas"],
        prefix: "Launchpad Next.js Kit",
      },
      {
        category: "UI Kits",
        fileType: "FIG",
        fileSize: "42 MB",
        thumb: "https://images.unsplash.com/photo-1586717791821-3f44a563fa4c?auto=format&fit=crop&w=900&q=80",
        tags: ["figma", "design-system", "ui-kit", "tokens"],
        prefix: "Vanguard Figma System",
      },
      {
        category: "Source Code",
        fileType: "ZIP",
        fileSize: "9 MB",
        thumb: "https://images.unsplash.com/photo-1555066931-4365d14bab8c?auto=format&fit=crop&w=900&q=80",
        tags: ["typescript", "express", "mongodb", "api"],
        prefix: "CoreAPI Microservice",
      },
      {
        category: "Graphics",
        fileType: "PSD",
        fileSize: "64 MB",
        thumb: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=900&q=80",
        tags: ["graphics", "illustrations", "vectors", "3d"],
        prefix: "Chroma Abstract Pack",
      },
      {
        category: "E-Books",
        fileType: "PDF",
        fileSize: "12 MB",
        thumb: "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=900&q=80",
        tags: ["ebook", "architecture", "engineering", "guide"],
        prefix: "Systems Engineering Playbook",
      },
      {
        category: "Presentations",
        fileType: "PPTX",
        fileSize: "28 MB",
        thumb: "https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=900&q=80",
        tags: ["pitch-deck", "slides", "startup", "keynote"],
        prefix: "Venture Deck Studio",
      },
    ];

    const extraDocs = [];
    const baseTime = Date.now() - 1000 * 60 * 60 * 24;
    for (let i = 0; i < needed; i++) {
      const tpl = templates[i % templates.length];
      const seller = sellersPool[i % sellersPool.length];
      const edition = Math.floor(i / templates.length) + 1;
      const price = 14 + ((i * 7) % 115);
      const hasDiscount = i % 3 === 0 && price > 22;
      const discountPrice = hasDiscount ? Math.max(9, price - 10) : null;
      const rating = Number((3.9 + ((i % 12) * 0.1)).toFixed(1));
      const createdAt = new Date(baseTime - i * 1000 * 60 * 35);

      extraDocs.push({
        name: `${tpl.prefix} v${edition}.${i % 4}`,
        category: tpl.category,
        shortDescription: `Production-ready ${tpl.category.toLowerCase()} edition ${edition} crafted for modern product teams.`,
        description: `Production-ready ${tpl.category.toLowerCase()} edition ${edition} crafted for modern product teams.`,
        fullDescription: `Built by ${seller.name} for fast shipping. Includes organized source files (${tpl.fileType}), responsive layouts, commercial license, and lifetime updates.`,
        thumbnail: tpl.thumb,
        previewImages: [tpl.thumb],
        price,
        discountPrice,
        tags: [...tpl.tags, `v${edition}`],
        fileType: tpl.fileType,
        fileSize: tpl.fileSize,
        storageKey: "sample-asset.txt",
        sellerId: seller.id,
        sellerName: seller.name,
        status: "approved",
        rejectionReason: null,
        totalSales: (i * 5) % 48,
        averageRating: Math.min(5, rating),
        reviewCount: 1 + (i % 9),
        isFeatured: false,
        createdAt,
        updatedAt: createdAt,
      });
    }

    await products.insertMany(extraDocs);
    console.log(`Inserted ${extraDocs.length} additional approved products (total approved: 100).`);
  }

  // 5. Optional 3 & 5 seed: default coupon PIXEL15 + sample product update notification
  const existingCouponsDoc = await categories.findOne({ slug: "__platform_coupons__" });
  if (!existingCouponsDoc) {
    await categories.insertOne({
      name: "Platform Coupons Config",
      slug: "__platform_coupons__",
      description: "Embedded coupon configuration",
      isActive: false,
      isSystemConfig: true,
      coupons: [
        {
          code: "PIXEL15",
          discountType: "percent",
          discountValue: 15,
          minOrderAmount: 10,
          usageLimit: 100,
          usedCount: 0,
          usedBy: [],
          expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
          isActive: true,
          createdAt: new Date().toISOString(),
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  await products.updateOne(
    { name: "Foundry Next.js 16 SaaS Starter" },
    {
      $set: {
        latestUpdate: {
          note: "v1.2: Added Next.js 16 Turbopack presets & updated Tailwind tokens.",
          updatedAt: new Date(Date.now() + 60_000),
        },
      },
    },
  );

  console.log("Seed completed successfully!");
  console.log("Demo Credentials:");
  console.log("  Admin:  admin@pixelmart.studio / Admin123!");
  console.log("  Seller: seller1@pixelmart.studio / Seller123!");
  console.log("  Buyer:  buyer1@pixelmart.studio / Buyer123!");
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
