// المخزون - نواقص المخزون (مدمجة داخل شاشة الأرصدة)
import React from 'react';
import Inventory from '../Inventory';

const StockShortage: React.FC = () => <Inventory initialView="shortage" />;

export default StockShortage;
