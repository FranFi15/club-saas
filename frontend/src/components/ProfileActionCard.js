import React from 'react';
import { View } from 'react-native';
import { profileCardStyles } from './ProfileInfoRow';

/** Groups profile action rows into a single card. */
export default function ProfileActionCard({ theme, children, style }) {
  const items = React.Children.toArray(children).filter(Boolean);
  if (!items.length) return null;

  return (
    <View
      style={[
        profileCardStyles.card,
        { backgroundColor: theme.surface, borderColor: theme.border },
        style,
      ]}
    >
      {items}
    </View>
  );
}
