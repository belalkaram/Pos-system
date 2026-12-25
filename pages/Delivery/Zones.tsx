import React from 'react';
import { EntityPage } from '../../components/dynamic/EntityPage';
import { DELIVERY_ZONE_ENTITY } from '../../core/forms/entities';

const Zones: React.FC = () => <EntityPage entity={DELIVERY_ZONE_ENTITY} />;
export default Zones;
