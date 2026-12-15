// الخزينة - الأرباح الشهرية (مدمجة داخل قائمة الدخل)
import React from 'react';
import IncomeStatement from '../Accounting/IncomeStatement';

const MonthlyProfits: React.FC = () => <IncomeStatement initialView="monthly" />;

export default MonthlyProfits;
