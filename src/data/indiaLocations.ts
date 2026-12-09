import type { LatLng } from '../types.ts';

export interface IndiaLocation extends LatLng {
  city: string;
  state: string;
  region: 'East' | 'North' | 'West' | 'South' | 'Central' | 'Northeast' | 'UT';
}

export const INDIA_LOCATIONS: IndiaLocation[] = [
  // West Bengal & East India
  { lat: 22.5839, lng: 88.3426, label: 'Howrah Junction Railway Station, Howrah', city: 'Howrah', state: 'West Bengal', region: 'East' },
  { lat: 22.5726, lng: 88.3639, label: 'Esplanade Metro, Kolkata', city: 'Kolkata', state: 'West Bengal', region: 'East' },
  { lat: 22.5797, lng: 88.4317, label: 'Salt Lake Sector V, IT Hub, Kolkata', city: 'Salt Lake', state: 'West Bengal', region: 'East' },
  { lat: 22.5551, lng: 88.3516, label: 'Park Street Crossing, Kolkata', city: 'Kolkata', state: 'West Bengal', region: 'East' },
  { lat: 22.5666, lng: 88.3704, label: 'Sealdah Station, Kolkata', city: 'Kolkata', state: 'West Bengal', region: 'East' },
  { lat: 22.5646, lng: 88.3167, label: 'Shibpur Botanical Garden Gate, Howrah', city: 'Howrah', state: 'West Bengal', region: 'East' },
  { lat: 22.6164, lng: 88.4648, label: 'New Town Eco Park, Kolkata', city: 'Kolkata', state: 'West Bengal', region: 'East' },
  { lat: 26.7271, lng: 88.3953, label: 'Siliguri Junction, Siliguri', city: 'Siliguri', state: 'West Bengal', region: 'East' },
  { lat: 23.5204, lng: 87.3119, label: 'Durgapur City Centre, Durgapur', city: 'Durgapur', state: 'West Bengal', region: 'East' },
  { lat: 25.6039, lng: 85.1376, label: 'Patna Junction, Patna', city: 'Patna', state: 'Bihar', region: 'East' },
  { lat: 24.7914, lng: 85.0002, label: 'Gaya Railway Station, Gaya', city: 'Gaya', state: 'Bihar', region: 'East' },
  { lat: 23.3441, lng: 85.3096, label: 'Firayalal Chowk, Ranchi', city: 'Ranchi', state: 'Jharkhand', region: 'East' },
  { lat: 22.8046, lng: 86.2029, label: 'Bistupur Main Road, Jamshedpur', city: 'Jamshedpur', state: 'Jharkhand', region: 'East' },
  { lat: 20.2668, lng: 85.8436, label: 'Bhubaneswar Railway Station, Master Canteen', city: 'Bhubaneswar', state: 'Odisha', region: 'East' },
  { lat: 20.4625, lng: 85.8830, label: 'Badambadi Bus Stand, Cuttack', city: 'Cuttack', state: 'Odisha', region: 'East' },

  // North India & Delhi NCR
  { lat: 28.6315, lng: 77.2167, label: 'Connaught Place, New Delhi', city: 'New Delhi', state: 'Delhi', region: 'UT' },
  { lat: 28.6429, lng: 77.2191, label: 'New Delhi Railway Station (NDLS)', city: 'New Delhi', state: 'Delhi', region: 'UT' },
  { lat: 28.5562, lng: 77.1000, label: 'IGI Airport Terminal 3, New Delhi', city: 'New Delhi', state: 'Delhi', region: 'UT' },
  { lat: 28.4595, lng: 77.0266, label: 'CyberHub, DLF Phase 2, Gurugram', city: 'Gurugram', state: 'Haryana', region: 'North' },
  { lat: 28.4089, lng: 77.3178, label: 'Bata Chowk Metro, Faridabad', city: 'Faridabad', state: 'Haryana', region: 'North' },
  { lat: 28.5708, lng: 77.3271, label: 'Sector 18 Market, Noida', city: 'Noida', state: 'Uttar Pradesh', region: 'North' },
  { lat: 26.8467, lng: 80.9462, label: 'Hazratganj Crossing, Lucknow', city: 'Lucknow', state: 'Uttar Pradesh', region: 'North' },
  { lat: 25.3176, lng: 82.9739, label: 'Varanasi Cantt Railway Station', city: 'Varanasi', state: 'Uttar Pradesh', region: 'North' },
  { lat: 27.1767, lng: 78.0081, label: 'Taj East Gate, Agra', city: 'Agra', state: 'Uttar Pradesh', region: 'North' },
  { lat: 26.4499, lng: 80.3319, label: 'Kanpur Central Station', city: 'Kanpur', state: 'Uttar Pradesh', region: 'North' },
  { lat: 26.9124, lng: 75.7873, label: 'MI Road, Panch Batti, Jaipur', city: 'Jaipur', state: 'Rajasthan', region: 'North' },
  { lat: 24.5854, lng: 73.7125, label: 'Fateh Sagar Lake, Udaipur', city: 'Udaipur', state: 'Rajasthan', region: 'North' },
  { lat: 26.2389, lng: 73.0243, label: 'Jodhpur Railway Station, Jodhpur', city: 'Jodhpur', state: 'Rajasthan', region: 'North' },
  { lat: 30.7333, lng: 76.7794, label: 'Sector 17 Plaza, Chandigarh', city: 'Chandigarh', state: 'Chandigarh', region: 'UT' },
  { lat: 31.6340, lng: 74.8723, label: 'Hall Gate, Amritsar', city: 'Amritsar', state: 'Punjab', region: 'North' },
  { lat: 30.9010, lng: 75.8573, label: 'Clock Tower, Ludhiana', city: 'Ludhiana', state: 'Punjab', region: 'North' },
  { lat: 30.3165, lng: 78.0322, label: 'Clock Tower (Ghanta Ghar), Dehradun', city: 'Dehradun', state: 'Uttarakhand', region: 'North' },
  { lat: 31.1048, lng: 77.1734, label: 'The Ridge / Mall Road, Shimla', city: 'Shimla', state: 'Himachal Pradesh', region: 'North' },
  { lat: 34.0837, lng: 74.7973, label: 'Lal Chowk, Srinagar', city: 'Srinagar', state: 'Jammu & Kashmir', region: 'UT' },
  { lat: 32.7266, lng: 74.8570, label: 'Jammu Tawi Railway Station', city: 'Jammu', state: 'Jammu & Kashmir', region: 'UT' },
  { lat: 34.1526, lng: 77.5771, label: 'Leh Main Market, Leh', city: 'Leh', state: 'Ladakh', region: 'UT' },

  // West India
  { lat: 19.0760, lng: 72.8777, label: 'Bandra Kurla Complex (BKC), Mumbai', city: 'Mumbai', state: 'Maharashtra', region: 'West' },
  { lat: 18.9398, lng: 72.8355, label: 'Chhatrapati Shivaji Maharaj Terminus (CSMT), Mumbai', city: 'Mumbai', state: 'Maharashtra', region: 'West' },
  { lat: 19.1197, lng: 72.8464, label: 'Andheri Station West, Mumbai', city: 'Mumbai', state: 'Maharashtra', region: 'West' },
  { lat: 18.5204, lng: 73.8567, label: 'Shivajinagar Metro, Pune', city: 'Pune', state: 'Maharashtra', region: 'West' },
  { lat: 21.1458, lng: 79.0882, label: 'Sitabuldi Zero Mile, Nagpur', city: 'Nagpur', state: 'Maharashtra', region: 'West' },
  { lat: 23.0225, lng: 72.5714, label: 'SG Highway / Iskcon Cross Road, Ahmedabad', city: 'Ahmedabad', state: 'Gujarat', region: 'West' },
  { lat: 21.1702, lng: 72.8311, label: 'Surat Railway Station, Surat', city: 'Surat', state: 'Gujarat', region: 'West' },
  { lat: 22.3072, lng: 73.1812, label: 'Alkapuri Circle, Vadodara', city: 'Vadodara', state: 'Gujarat', region: 'West' },
  { lat: 15.4909, lng: 73.8278, label: 'Panjim Bus Stand, Panaji', city: 'Panaji', state: 'Goa', region: 'West' },
  { lat: 20.4143, lng: 72.8324, label: 'Nani Daman Jetty, Daman', city: 'Daman', state: 'Dadra & Nagar Haveli and Daman & Diu', region: 'UT' },

  // Central India
  { lat: 23.2599, lng: 77.4126, label: 'MP Nagar Zone 1, Bhopal', city: 'Bhopal', state: 'Madhya Pradesh', region: 'Central' },
  { lat: 22.7196, lng: 75.8577, label: 'Rajwada / Vijay Nagar, Indore', city: 'Indore', state: 'Madhya Pradesh', region: 'Central' },
  { lat: 21.2514, lng: 81.6296, label: 'Ghadi Chowk, Raipur', city: 'Raipur', state: 'Chhattisgarh', region: 'Central' },

  // South India
  { lat: 12.9716, lng: 77.5946, label: 'MG Road Metro, Bengaluru', city: 'Bengaluru', state: 'Karnataka', region: 'South' },
  { lat: 12.9352, lng: 77.6245, label: 'Koramangala 4th Block, Bengaluru', city: 'Bengaluru', state: 'Karnataka', region: 'South' },
  { lat: 12.9767, lng: 77.5713, label: 'Majestic Bus & Metro Hub, Bengaluru', city: 'Bengaluru', state: 'Karnataka', region: 'South' },
  { lat: 12.2958, lng: 76.6394, label: 'Mysuru Palace Gate, Mysuru', city: 'Mysuru', state: 'Karnataka', region: 'South' },
  { lat: 17.3850, lng: 78.4867, label: 'HITEC City Cyber Towers, Hyderabad', city: 'Hyderabad', state: 'Telangana', region: 'South' },
  { lat: 17.4399, lng: 78.4983, label: 'Secunderabad Junction, Hyderabad', city: 'Hyderabad', state: 'Telangana', region: 'South' },
  { lat: 13.0827, lng: 80.2707, label: 'Chennai Central Station, Chennai', city: 'Chennai', state: 'Tamil Nadu', region: 'South' },
  { lat: 13.0418, lng: 80.2341, label: 'T. Nagar Panagal Park, Chennai', city: 'Chennai', state: 'Tamil Nadu', region: 'South' },
  { lat: 11.0168, lng: 76.9558, label: 'Gandhipuram Bus Stand, Coimbatore', city: 'Coimbatore', state: 'Tamil Nadu', region: 'South' },
  { lat: 9.9252, lng: 78.1198, label: 'Meenakshi Temple East Tower, Madurai', city: 'Madurai', state: 'Tamil Nadu', region: 'South' },
  { lat: 17.6868, lng: 83.2185, label: 'RTC Complex, Visakhapatnam', city: 'Visakhapatnam', state: 'Andhra Pradesh', region: 'South' },
  { lat: 16.5062, lng: 80.6480, label: 'Benz Circle, Vijayawada', city: 'Vijayawada', state: 'Andhra Pradesh', region: 'South' },
  { lat: 9.9312, lng: 76.2673, label: 'MG Road Ernakulam, Kochi', city: 'Kochi', state: 'Kerala', region: 'South' },
  { lat: 8.5241, lng: 76.9366, label: 'Thampanoor Central, Thiruvananthapuram', city: 'Thiruvananthapuram', state: 'Kerala', region: 'South' },
  { lat: 11.9416, lng: 79.8083, label: 'Promenade Beach, Puducherry', city: 'Puducherry', state: 'Puducherry', region: 'UT' },
  { lat: 11.6234, lng: 92.7265, label: 'Aberdeen Bazaar, Sri Vijaya Puram (Port Blair)', city: 'Port Blair', state: 'Andaman & Nicobar Islands', region: 'UT' },
  { lat: 10.5667, lng: 72.6417, label: 'Kavaratti Jetty, Lakshadweep', city: 'Kavaratti', state: 'Lakshadweep', region: 'UT' },

  // Northeast India
  { lat: 26.1445, lng: 91.7362, label: 'Paltan Bazaar, Guwahati', city: 'Guwahati', state: 'Assam', region: 'Northeast' },
  { lat: 25.5788, lng: 91.8933, label: 'Police Bazar, Shillong', city: 'Shillong', state: 'Meghalaya', region: 'Northeast' },
  { lat: 27.3314, lng: 88.6138, label: 'MG Marg, Gangtok', city: 'Gangtok', state: 'Sikkim', region: 'Northeast' },
  { lat: 23.8315, lng: 91.2868, label: 'Ujjayanta Palace Square, Agartala', city: 'Agartala', state: 'Tripura', region: 'Northeast' },
  { lat: 24.8170, lng: 93.9368, label: 'Ima Keithel, Imphal', city: 'Imphal', state: 'Manipur', region: 'Northeast' },
  { lat: 23.7271, lng: 92.7176, label: 'Bara Bazar, Aizawl', city: 'Aizawl', state: 'Mizoram', region: 'Northeast' },
  { lat: 25.6751, lng: 94.1086, label: 'Kohima Main Town, Kohima', city: 'Kohima', state: 'Nagaland', region: 'Northeast' },
  { lat: 27.0844, lng: 93.6053, label: 'Itanagar Zero Point, Itanagar', city: 'Itanagar', state: 'Arunachal Pradesh', region: 'Northeast' },
];

export const ALL_INDIA_STATES: string[] = Array.from(
  new Set(INDIA_LOCATIONS.map((loc) => loc.state))
).sort();

export function findNearestIndiaArea(
  lat: number,
  lng: number
): { areaName: string; city: string; state: string; distanceKm: number } {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  let closest = INDIA_LOCATIONS[0];
  let bestDist = Number.POSITIVE_INFINITY;

  for (const loc of INDIA_LOCATIONS) {
    const dLat = toRad(loc.lat - lat);
    const dLng = toRad(loc.lng - lng);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat)) * Math.cos(toRad(loc.lat)) * Math.sin(dLng / 2) ** 2;
    const dist = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    if (dist < bestDist) {
      bestDist = dist;
      closest = loc;
    }
  }

  const roundedDist = Math.round(bestDist * 10) / 10;
  const areaName =
    roundedDist <= 4
      ? closest.label
      : roundedDist <= 35
        ? `${closest.city}, ${closest.state}`
        : `Near ${closest.city}, ${closest.state}`;

  return {
    areaName,
    city: closest.city,
    state: closest.state,
    distanceKm: roundedDist,
  };
}

