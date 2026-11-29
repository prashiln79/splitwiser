import React from 'react';
import { Text, TextProps, TextStyle } from 'react-native';
import { useAppTheme } from '../../theme';
import { typography, TypographyRole } from '../../theme/colors';

export interface AppTextProps extends TextProps {
  variant?: TypographyRole;
  color?: string;
  numeric?: boolean;
  weight?: '400' | '500' | '600' | '700';
  align?: 'left' | 'center' | 'right';
  children?: React.ReactNode;
}

export const AppText: React.FC<AppTextProps> = ({
  variant = 'bodyMedium',
  color,
  numeric = false,
  weight,
  align,
  style,
  children,
  ...restProps
}) => {
  const { colors } = useAppTheme();
  const roleStyle = typography.roles[variant] || typography.roles.bodyMedium;

  const resolvedStyle: TextStyle = {
    fontFamily: typography.fontFamilies.regular,
    fontSize: roleStyle.fontSize,
    lineHeight: roleStyle.lineHeight,
    fontWeight: weight || roleStyle.fontWeight,
    letterSpacing: roleStyle.letterSpacing,
    color: color || colors.textPrimary,
    ...(align ? { textAlign: align } : {}),
    ...(numeric ? typography.numeric : {}),
  };

  return (
    <Text style={[resolvedStyle, style]} {...restProps}>
      {children}
    </Text>
  );
};
