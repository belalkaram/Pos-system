import React from 'react';
import { EntityPage } from '../../components/dynamic/EntityPage';
import { DRIVER_ENTITY } from '../../core/forms/entities';

const Drivers: React.FC = () => <EntityPage entity={DRIVER_ENTITY} />;
export default Drivers;
