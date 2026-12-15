
import React, { useState } from 'react';
import {
  LayoutDashboard, ShoppingCart, Archive, Users, Settings,
  BarChart3, UtensilsCrossed, Landmark, Wallet, Warehouse,
  ShieldCheck, Globe, Zap, Database, Smartphone, Laptop,
  ChevronRight, ChevronLeft, Layers, Cpu, Code2, Copyright
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

const Presentation: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const [activeSlide, setActiveSlide] = useState(0);

  const slides = [
    {
      title: ar ? "نظرة عامة على المشروع" : "Project Overview",
      subtitle: ar ? "نظام المحاسب الذكي V2.5" : "Smart Accountant System V2.5",
      description: ar
        ? "نظام إداري متكامل مصمم خصيصاً للمطاعم والمنشآت التجارية، يجمع بين البساطة في الاستخدام والتعقيد الهندسي في المعالجة."
        : "An integrated management system tailored for restaurants and commercial businesses, combining ease of use with robust engineering.",
      icon: LayoutDashboard,
      color: "from-orange-400 to-red-500",
      features: ar
        ? ["واجهة مستخدم احترافية", "دعم كامل للغتين (AR/EN)", "أداء فائق السرعة", "تصميم متجاوب بالكامل"]
        : ["Professional User Interface", "Full Bilingual Support (AR/EN)", "Blazing Fast Performance", "Fully Responsive Design"]
    },
    {
      title: ar ? "الهيكل الهندسي والتقني" : "Engineering & Tech Stack",
      subtitle: ar ? "البنية التقنية للنظام" : "The Technical Stack",
      description: ar
        ? "تم بناء النظام باستخدام أحدث التقنيات لضمان الاستقرار والأمان."
        : "Built with modern technologies to ensure stability, reliability, and security.",
      icon: Cpu,
      color: "from-blue-400 to-cyan-500",
      features: ["React 19 & TypeScript", "Context API State Management", "Tailwind CSS Design System", "Local Persistence (Offline First)"]
    },
    {
      title: ar ? "محرك المبيعات (POS)" : "Point of Sale Engine (POS)",
      subtitle: ar ? "نقطة بيع متقدمة" : "Advanced Point of Sale",
      description: ar
        ? "نظام بيع ذكي يدعم العمليات المعقدة في ثوانٍ معدودة."
        : "Smart sales engine supporting complex workflows in seconds.",
      icon: ShoppingCart,
      color: "from-green-400 to-emerald-600",
      features: ar
        ? ["تعدد الأحجام والأنواع (Variants)", "إضافات مخصصة لكل صنف (Add-ons)", "دعم الطاولات، السفري والتوصيل", "طباعة فواتير حرارية متوافقة مع معايير الزكاة"]
        : ["Multiple Sizes & Variants", "Custom Item Add-ons", "Dine-in, Takeaway & Delivery", "ZATCA-Compliant Thermal Receipts"]
    },
    {
      title: ar ? "إدارة المخزون والمستودعات" : "Inventory & Warehouses",
      subtitle: ar ? "ذكاء المخزون" : "Inventory Intelligence",
      description: ar
        ? "تتبع دقيق لكل جرام من المواد الخام عبر مواقع تخزين متعددة."
        : "Accurate tracking of every raw material across multiple storage locations.",
      icon: Archive,
      color: "from-purple-400 to-indigo-600",
      features: ar
        ? ["تنبيهات الحد الأدنى للمخزون", "تحويلات بين المستودعات", "تتبع حركة الصنف (Stock Movement)", "ربط المشتريات بتكلفة الوحدة"]
        : ["Low Stock Alerts", "Inter-Warehouse Transfers", "Full Stock Movement Tracking", "Unit Cost Linked to Purchases"]
    },
    {
      title: ar ? "الموارد البشرية والرواتب" : "HR & Payroll",
      subtitle: ar ? "محرك الموارد البشرية والرواتب" : "HR & Payroll Engine",
      description: ar
        ? "إدارة كاملة للكادر الوظيفي وحساباتهم المالية."
        : "Complete staff management and financial payroll processing.",
      icon: Users,
      color: "from-pink-400 to-rose-600",
      features: ar
        ? ["تسجيل حضور وانصراف ذكي", "مسيرات رواتب آلية", "إدارة السلف والجزاءات", "تتبع المكافآت الشهرية"]
        : ["Smart Attendance Tracking", "Automated Payroll Runs", "Advances & Deductions Management", "Monthly Bonuses Tracking"]
    },
    {
      title: ar ? "الخزينة والذكاء المالي" : "Treasury & Financial Intelligence",
      subtitle: ar ? "الذكاء المالي" : "Financial Intelligence",
      description: ar
        ? "تقارير مالية فورية تعكس حالة المنشأة بكل دقة."
        : "Real-time financial reports reflecting business performance accurately.",
      icon: Landmark,
      color: "from-amber-400 to-orange-600",
      features: ar
        ? ["سندات قبض وصرف فورية", "تتبع ديون العملاء والموردين", "تقارير أرباح وخسائر", "تحليل توزيع القائمة مبيعاً"]
        : ["Instant Receipt & Payment Vouchers", "Customer & Supplier Balances", "Profit & Loss Statements", "Menu Sales Mix Analysis"]
    }
  ];

  const nextSlide = () => setActiveSlide((prev) => (prev + 1) % slides.length);
  const prevSlide = () => setActiveSlide((prev) => (prev - 1 + slides.length) % slides.length);

  const currentSlide = slides[activeSlide];

  return (
    <div className="min-h-full flex flex-col items-center justify-center py-10 px-4 font-cairo overflow-hidden relative">
      {/* Background Glows */}
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-primary/10 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-accentBlue/10 rounded-full blur-[120px] pointer-events-none" />

      <div className="max-w-6xl w-full grid grid-cols-1 lg:grid-cols-2 gap-5 items-center relative z-10 mb-20">

        {/* Left Side: Content */}
        <div className="space-y-4 animate-in fade-in slide-in-from-right duration-700">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-surface rounded-xl border border-cardAccent">
            <Zap size={14} className="text-primary" />
            <span className="text-xs font-black uppercase tracking-widest text-secondary">{ar ? 'نظرة عامة على النظام' : 'System Overview'}</span>
          </div>

          <div className="space-y-4">
            <h1 className="text-3xl md:text-7xl font-black text-textPrimary leading-tight">
              {currentSlide.title}
            </h1>
            <h2 className={`text-xl md:text-xl font-black bg-gradient-to-l ${currentSlide.color} bg-clip-text text-transparent`}>
              {currentSlide.subtitle}
            </h2>
            <p className="text-secondary text-lg leading-relaxed max-w-xl">
              {currentSlide.description}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {currentSlide.features.map((feature, idx) => (
              <div key={idx} className="flex items-center gap-3 bg-surface p-4 rounded-2xl border border-cardAccent group hover:border-primary/30 transition-all">
                <div className={`w-8 h-8 rounded-lg bg-gradient-to-br ${currentSlide.color} flex items-center justify-center text-white shrink-0 shadow-lg`}>
                  <ShieldCheck size={18} />
                </div>
                <span className="text-sm font-bold text-textPrimary">{feature}</span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3 pt-8">
            <div className="flex gap-3">
              <button onClick={prevSlide} className="p-4 bg-surface rounded-2xl border border-cardAccent text-textPrimary hover:bg-primary hover:text-background transition-all">
                <ChevronRight size={24} />
              </button>
              <button onClick={nextSlide} className="p-4 bg-surface rounded-2xl border border-cardAccent text-textPrimary hover:bg-primary hover:text-background transition-all">
                <ChevronLeft size={24} />
              </button>
            </div>
            <div className="flex gap-2">
              {slides.map((_, idx) => (
                <div key={idx} className={`h-1.5 rounded-full transition-all duration-500 ${idx === activeSlide ? 'w-8 bg-primary' : 'w-2 bg-cardAccent'}`} />
              ))}
            </div>
          </div>
        </div>

        {/* Right Side: Visual representation */}
        <div className="hidden lg:flex justify-center items-center animate-in zoom-in fade-in duration-1000">
          <div className="relative w-full aspect-square max-w-md">
            <div className={`absolute inset-0 bg-gradient-to-br ${currentSlide.color} rounded-3xl opacity-20 blur-[80px] animate-pulse`} />
            <div className="relative bg-surface rounded-3xl border border-cardAccent p-6 sm:p-10 shadow-2xl flex items-center justify-center">
              <div className={`w-64 h-64 rounded-3xl bg-gradient-to-br ${currentSlide.color} flex items-center justify-center shadow-2xl`}>
                <currentSlide.icon size={140} className="text-white drop-shadow-lg" />
              </div>

              {/* Floating icons */}
              <div className="absolute top-10 left-10 p-4 bg-background/80 rounded-2xl border border-cardAccent shadow-xl animate-bounce" style={{ animationDuration: '3s' }}>
                <Code2 className="text-primary" size={24} />
              </div>
              <div className="absolute bottom-10 right-10 p-4 bg-background/80 rounded-2xl border border-cardAccent shadow-xl animate-bounce" style={{ animationDuration: '4s' }}>
                <Database className="text-accentBlue" size={24} />
              </div>
              <div className="absolute top-1/2 -right-8 p-4 bg-background/80 rounded-2xl border border-cardAccent shadow-xl animate-pulse">
                <Globe className="text-accentGreen" size={24} />
              </div>
            </div>
          </div>
        </div>

      </div>

      {/* Developer Credits Footer */}
      <div className="w-full bg-surface/50 border-t border-cardAccent py-8 mt-auto backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 flex flex-col md:flex-row justify-between items-center gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-primary rounded-xl flex items-center justify-center text-background font-black text-xl shadow-lg glow-primary">
              B
            </div>
            <div>
              <h3 className="text-textPrimary font-black text-lg">{ar ? 'تطوير ' : 'Developed by '}<a href="https://belalkaram.dev" target="_blank" rel="noopener noreferrer" className="underline hover:text-primary">{ar ? 'م. بلال كرم' : 'Eng. Belal Karam'}</a></h3>
              <p className="text-secondary text-xs font-bold uppercase tracking-widest">{ar ? 'مهندس برمجيات رئيسي' : 'Lead Software Architect'}</p>
            </div>
          </div>

          <div className="flex gap-4 opacity-70">
            <div className="flex items-center gap-2 text-textPrimary font-bold text-xs"><Layers size={14} /> v2.5.0</div>
            <div className="flex items-center gap-2 text-textPrimary font-bold text-xs"><Copyright size={14} /> {ar ? '2025 جميع الحقوق محفوظة' : '2025 All Rights Reserved'}</div>
          </div>
        </div>
      </div>

    </div>
  );
};

export default Presentation;
