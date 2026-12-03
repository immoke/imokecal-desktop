import React from 'react'
import markUrl from '../../assets/mark.svg'

/** The app mark generated from resources/icon.svg. */
export const AppMark: React.FC<{ size: number; className?: string }> = ({ size, className }) => (
  <img
    src={markUrl}
    alt="imokecal-desktop"
    width={size}
    height={size}
    draggable={false}
    className={`shrink-0 select-none ${className ?? ''}`}
  />
)
